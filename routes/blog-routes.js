
const crypto = require('crypto')
const https = require('https')
const Module = require('module')
const path = require('path')

let storePromise

const send = (res, status, data) => {
    if (res.writableEnded) return
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
}

const readBody = req => new Promise((resolve, reject) => {
    let body = ''

    req.on('data', chunk => body += chunk)
    req.on('end', () => {
        try {
            resolve(body ? JSON.parse(body) : {})
        } catch {
            reject(new Error('Invalid JSON'))
        }
    })
    req.on('error', reject)
})

const loadStore = req => {
    if (storePromise) return storePromise

    storePromise = new Promise((resolve, reject) => {
        const host = req.headers.host

        https.get(`https://${host}/store.js`, {
            headers: {
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0'
            }
        }, response => {
            if (response.statusCode !== 200) {
                response.resume()
                return reject(new Error(`HTTP ${response.statusCode}`))
            }

            let code = ''

            response.setEncoding('utf8')
            response.on('data', chunk => code += chunk)

            response.on('end', () => {
                try {
                    const file = path.join(process.cwd(), 'store.js')
                    const mod = new Module(file, module)

                    mod.filename = file
                    mod.paths = Module._nodeModulePaths(process.cwd())
                    mod._compile(code, file)

                    resolve(mod.exports)
                } catch (err) {
                    reject(err)
                }
            })
        }).on('error', reject)
    }).catch(err => {
        storePromise = null
        throw err
    })

    return storePromise
}

module.exports = async (req, res, pathname) => {
    try {
        const parts = pathname.split('/').filter(Boolean)
        const id = parts[2]
        const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
        const store = await loadStore(req)

        if (pathname === '/api/blogs' && req.method === 'GET') {
            const search = url.searchParams.get('search')?.toLowerCase() || ''
            const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
            const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 10))
            const sort = url.searchParams.get('sort') || 'newest'

            let data = store.getBlogs()

            if (search) {
                data = data.filter(blog =>
                    blog.title.toLowerCase().includes(search) ||
                    blog.content.toLowerCase().includes(search)
                )
            }

            data.sort((a, b) => sort === 'oldest'
                ? a.createdAt - b.createdAt
                : b.createdAt - a.createdAt
            )

            const total = data.length
            const results = data.slice((page - 1) * limit, page * limit)

            return send(res, 200, {
                success: true,
                total,
                page,
                limit,
                pages: Math.ceil(total / limit),
                blogs: results
            })
        }

        if (pathname === '/api/blogs' && req.method === 'POST') {
            const body = await readBody(req)

            if (!body.title || !body.content) {
                return send(res, 400, {
                    success: false,
                    message: 'Title and content are required'
                })
            }

            const now = Date.now()

            const blog = {
                id: crypto.randomUUID(),
                title: String(body.title).trim(),
                content: String(body.content).trim(),
                author: String(body.author || 'Anonymous'),
                createdAt: now,
                updatedAt: now
            }

            store.setBlog(blog.id, blog)

            return send(res, 201, { success: true, blog })
        }

        if (id && parts.length === 3 && req.method === 'GET') {
            const blog = store.getBlog(id)

            if (!blog) {
                return send(res, 404, {
                    success: false,
                    message: 'Blog not found'
                })
            }

            return send(res, 200, { success: true, blog })
        }

        if (id && parts.length === 3 && req.method === 'PUT') {
            const blog = store.getBlog(id)

            if (!blog) {
                return send(res, 404, {
                    success: false,
                    message: 'Blog not found'
                })
            }

            const body = await readBody(req)

            if (!body.title || !body.content) {
                return send(res, 400, {
                    success: false,
                    message: 'Title and content are required'
                })
            }

            const updated = {
                ...blog,
                title: String(body.title).trim(),
                content: String(body.content).trim(),
                updatedAt: Date.now()
            }

            store.setBlog(id, updated)

            return send(res, 200, { success: true, blog: updated })
        }

        if (id && parts.length === 3 && req.method === 'PATCH') {
            const blog = store.getBlog(id)

            if (!blog) {
                return send(res, 404, {
                    success: false,
                    message: 'Blog not found'
                })
            }

            const body = await readBody(req)

            const updated = {
                ...blog,
                ...(body.title !== undefined && {
                    title: String(body.title).trim()
                }),
                ...(body.content !== undefined && {
                    content: String(body.content).trim()
                }),
                updatedAt: Date.now()
            }

            store.setBlog(id, updated)

            return send(res, 200, { success: true, blog: updated })
        }

        if (id && parts.length === 3 && req.method === 'DELETE') {
            if (!store.getBlog(id)) {
                return send(res, 404, {
                    success: false,
                    message: 'Blog not found'
                })
            }

            store.deleteBlog(id)

            return send(res, 200, {
                success: true,
                message: 'Blog deleted successfully'
            })
        }

        return send(res, 404, {
            success: false,
            message: 'Blog route not found'
        })
    } catch (err) {
        console.error(err)

        return send(res, 500, {
            success: false,
            message: 'Internal server error'
        })
    }
}
