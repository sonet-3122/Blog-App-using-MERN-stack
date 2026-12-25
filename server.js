
const http = require('http')
const crypto = require('crypto')
const userRouter = require('./routes/user-routes')
const blogRouter = require('./routes/blog-routes')

const PORT = process.env.PORT || 5001
const MAX_BODY = 10 * 1024 * 1024
const REQUEST_TIMEOUT = 30000
const START_TIME = Date.now()

const origins = process.env.CORS_ORIGINS?.split(',') || ['*']

const mime = {
    json: 'application/json; charset=utf-8',
    text: 'text/plain; charset=utf-8',
    html: 'text/html; charset=utf-8'
}

const send = (res, status, data, type = mime.json) => {
    if (res.writableEnded) return
    res.writeHead(status, { 'Content-Type': type })
    res.end(typeof data === 'string' ? data : JSON.stringify(data))
}

const security = (res, origin) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    res.setHeader('X-DNS-Prefetch-Control', 'off')

    if (origin && (origins.includes('*') || origins.includes(origin))) {
        res.setHeader('Access-Control-Allow-Origin', origins.includes('*') ? '*' : origin)
        res.setHeader('Vary', 'Origin')
    }
}

const parseBody = req => new Promise((resolve, reject) => {
    let body = ''
    let size = 0

    req.on('data', chunk => {
        size += chunk.length

        if (size > MAX_BODY) {
            reject(Object.assign(new Error('Payload too large'), { status: 413 }))
            req.destroy()
            return
        }

        body += chunk.toString()
    })

    req.on('end', () => {
        if (!body) return resolve({})

        if (req.headers['content-type']?.includes('application/json')) {
            try {
                resolve(JSON.parse(body))
            } catch {
                reject(Object.assign(new Error('Invalid JSON'), { status: 400 }))
            }
        } else {
            resolve(body)
        }
    })

    req.on('error', reject)
})

const context = async (req, res) => {
    req.id = crypto.randomUUID()
    req.ip = req.socket.remoteAddress
    req.query = Object.fromEntries(new URL(req.url, `http://${req.headers.host || 'localhost'}`).searchParams)
    req.params = {}
    req.body = await parseBody(req)

    res.setHeader('X-Request-ID', req.id)
}

const log = (req, res, start) => {
    console.log(JSON.stringify({
        id: req.id,
        method: req.method,
        url: req.url,
        status: res.statusCode,
        duration: Date.now() - start,
        ip: req.ip,
        time: new Date().toISOString()
    }))
}

const app = http.createServer(async (req, res) => {
    const start = Date.now()
    const origin = req.headers.origin

    security(res, origin)

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-ID')
    res.setHeader('Access-Control-Max-Age', '86400')

    res.on('finish', () => log(req, res, start))

    if (req.method === 'OPTIONS') {
        if (origin && !origins.includes('*') && !origins.includes(origin)) {
            return send(res, 403, { error: 'Origin not allowed' })
        }

        res.writeHead(204)
        return res.end()
    }

    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(req.method)) {
        return send(res, 405, { error: 'Method not allowed' })
    }

    try {
        await context(req, res)

        const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
        const pathname = url.pathname

        if (pathname === '/health') {
            return send(res, 200, {
                status: 'online',
                uptime: process.uptime(),
                memory: process.memoryUsage(),
                pid: process.pid
            })
        }

        if (pathname === '/api') {
            return send(res, 200, 'hello', mime.text)
        }

        if (pathname.startsWith('/api/users')) {
            return await userRouter(req, res, pathname)
        }

        if (pathname.startsWith('/api/blogs')) {
            return await blogRouter(req, res, pathname)
        }

        send(res, 404, { error: 'Route not found' })
    } catch (err) {
        console.error(`[${req.id || 'unknown'}]`, err)

        if (!res.headersSent) {
            send(res, err.status || 500, {
                error: err.status ? err.message : 'Internal server error',
                requestId: req.id
            })
        } else if (!res.writableEnded) {
            res.end()
        }
    }
})

app.requestTimeout = REQUEST_TIMEOUT
app.headersTimeout = 15000
app.keepAliveTimeout = 5000
app.maxRequestsPerSocket = 1000

app.on('clientError', (err, socket) => {
    console.error('Client error:', err.message)

    if (socket.writable) {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
    }
})

app.on('error', err => console.error('Server error:', err))

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`)
    console.log(`Health: http://localhost:${PORT}/health`)
})

const shutdown = signal => {
    console.log(`${signal} received, shutting down...`)

    app.close(err => {
        if (err) {
            console.error(err)
            process.exitCode = 1
        }

        process.exit()
    })

    setTimeout(() => process.exit(1), 10000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
