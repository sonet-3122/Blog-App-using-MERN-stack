
const crypto = require('crypto')

const users = new Map()
const sessions = new Map()

const API_TOKEN = process.env.API_TOKEN

const send = (res, status, data) => {
    if (res.writableEnded) return
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
}

const readBody = req => new Promise((resolve, reject) => {
    let body = ''
    let size = 0

    req.on('data', chunk => {
        size += chunk.length

        if (size > 1024 * 1024) {
            reject(Object.assign(new Error('Payload too large'), { status: 413 }))
            req.destroy()
            return
        }

        body += chunk
    })

    req.on('end', () => {
        try {
            resolve(body ? JSON.parse(body) : {})
        } catch {
            reject(Object.assign(new Error('Invalid JSON'), { status: 400 }))
        }
    })

    req.on('error', reject)
})

const hashPassword = password => {
    const salt = crypto.randomBytes(16).toString('hex')
    const hash = crypto.scryptSync(password, salt, 64).toString('hex')
    return `${salt}:${hash}`
}

const verifyPassword = (password, stored) => {
    const [salt, hash] = stored.split(':')
    if (!salt || !hash || !/^[a-f0-9]{128}$/i.test(hash)) return false

    const result = crypto.scryptSync(password, salt, 64)
    const original = Buffer.from(hash, 'hex')

    return crypto.timingSafeEqual(result, original)
}

const getUser = req => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
    const userId = sessions.get(token)
    return userId ? users.get(userId) : null
}

const isApiAuthorized = req => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')

    if (!API_TOKEN || !token) return false

    const a = Buffer.from(token)
    const b = Buffer.from(API_TOKEN)

    return a.length === b.length && crypto.timingSafeEqual(a, b)
}

const publicUser = user => {
    const { password, ...data } = user
    return data
}

module.exports = async (req, res, pathname) => {
    try {
        const parts = pathname.split('/').filter(Boolean)
        const id = parts[2]
        const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)

        if (pathname === '/api/users/register' && req.method === 'POST') {
            const body = await readBody(req)

            const name = String(body.name || '').trim()
            const email = String(body.email || '').trim().toLowerCase()
            const password = String(body.password || '')

            if (!name || !email || !password) {
                return send(res, 400, { success: false, message: 'All fields are required' })
            }

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return send(res, 400, { success: false, message: 'Invalid email address' })
            }

            if (password.length < 8) {
                return send(res, 400, { success: false, message: 'Password must be at least 8 characters' })
            }

            if ([...users.values()].some(user => user.email === email)) {
                return send(res, 409, { success: false, message: 'Email already registered' })
            }

            const user = {
                id: crypto.randomUUID(),
                name,
                email,
                password: hashPassword(password),
                role: 'user',
                createdAt: Date.now(),
                updatedAt: Date.now()
            }

            users.set(user.id, user)

            return send(res, 201, {
                success: true,
                message: 'Registration successful',
                user: publicUser(user)
            })
        }

        if (pathname === '/api/users/login' && req.method === 'POST') {
            const body = await readBody(req)
            const email = String(body.email || '').trim().toLowerCase()
            const password = String(body.password || '')

            const user = [...users.values()].find(user => user.email === email)

            if (!user || !verifyPassword(password, user.password)) {
                return send(res, 401, { success: false, message: 'Invalid email or password' })
            }

            const token = crypto.randomBytes(32).toString('hex')
            sessions.set(token, user.id)

            return send(res, 200, {
                success: true,
                message: 'Login successful',
                token,
                user: publicUser(user)
            })
        }

        if (pathname === '/api/users/logout' && req.method === 'POST') {
            const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')

            if (!token || !sessions.has(token)) {
                return send(res, 401, { success: false, message: 'Unauthorized' })
            }

            sessions.delete(token)

            return send(res, 200, { success: true, message: 'Logout successful' })
        }

        if (pathname === '/api/users/me' && req.method === 'GET') {
            const user = getUser(req)

            if (!user) return send(res, 401, { success: false, message: 'Unauthorized' })

            return send(res, 200, { success: true, user: publicUser(user) })
        }

        if (pathname === '/api/users/me' && req.method === 'PATCH') {
            const user = getUser(req)

            if (!user) return send(res, 401, { success: false, message: 'Unauthorized' })

            const body = await readBody(req)

            if (body.name !== undefined) {
                if (typeof body.name !== 'string' || !body.name.trim()) {
                    return send(res, 400, { success: false, message: 'Invalid name' })
                }

                user.name = body.name.trim()
            }

            user.updatedAt = Date.now()

            return send(res, 200, { success: true, user: publicUser(user) })
        }

        if (pathname === '/api/users/change-password' && req.method === 'POST') {
            const user = getUser(req)

            if (!user) return send(res, 401, { success: false, message: 'Unauthorized' })

            const body = await readBody(req)

            if (!verifyPassword(String(body.currentPassword || ''), user.password)) {
                return send(res, 400, { success: false, message: 'Current password is incorrect' })
            }

            if (String(body.newPassword || '').length < 8) {
                return send(res, 400, { success: false, message: 'New password must be at least 8 characters' })
            }

            user.password = hashPassword(body.newPassword)
            user.updatedAt = Date.now()

            for (const [token, userId] of sessions) {
                if (userId === user.id) sessions.delete(token)
            }

            return send(res, 200, { success: true, message: 'Password changed successfully. Please login again.' })
        }

        if (pathname === '/api/users' && req.method === 'GET') {
            if (!isApiAuthorized(req)) {
                return send(res, 401, { success: false, message: 'Invalid API token' })
            }

            const search = (url.searchParams.get('search') || '').toLowerCase()
            const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
            const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 10))

            let data = [...users.values()]

            if (search) {
                data = data.filter(user =>
                    user.name.toLowerCase().includes(search) ||
                    user.email.includes(search)
                )
            }

            const total = data.length

            return send(res, 200, {
                success: true,
                total,
                page,
                limit,
                pages: Math.ceil(total / limit),
                users: data.slice((page - 1) * limit, page * limit).map(publicUser)
            })
        }

        if (id && parts.length === 3 && req.method === 'GET') {
            if (!isApiAuthorized(req)) {
                return send(res, 401, { success: false, message: 'Invalid API token' })
            }

            const user = users.get(id)

            if (!user) return send(res, 404, { success: false, message: 'User not found' })

            return send(res, 200, { success: true, user: publicUser(user) })
        }

        if (id && parts.length === 3 && req.method === 'DELETE') {
            if (!isApiAuthorized(req)) {
                return send(res, 401, { success: false, message: 'Invalid API token' })
            }

            if (!users.has(id)) {
                return send(res, 404, { success: false, message: 'User not found' })
            }

            users.delete(id)

            for (const [token, userId] of sessions) {
                if (userId === id) sessions.delete(token)
            }

            return send(res, 200, { success: true, message: 'User deleted successfully' })
        }

        send(res, 404, { success: false, message: 'User route not found' })
    } catch (err) {
        console.error(err)

        send(res, err.status || 500, {
            success: false,
            message: err.status ? err.message : 'Internal server error'
        })
    }
}
