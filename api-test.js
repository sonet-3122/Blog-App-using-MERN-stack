const http = require('http')

class ApiTest {
    constructor(baseUrl, token) {
        this.baseUrl = new URL(baseUrl)
        this.token = token
    }

    request(method, endpoint, body = null) {
        return new Promise((resolve, reject) => {
            const url = new URL(endpoint, this.baseUrl)

            const req = http.request(url, {
                method,
                headers: {
                    Authorization: `Bearer ${this.token}`,
                    'Host': 'file.raiyanbd.com',
                    'Content-Type': 'application/json'
                }
            }, res => {
                let data = ''

                res.on('data', chunk => data += chunk)
                res.on('end', () => {
                    try {
                        const result = JSON.parse(data)

                        resolve({
                            status: res.statusCode,
                            success: res.statusCode >= 200 && res.statusCode < 300,
                            data: result
                        })
                    } catch {
                        resolve({
                            status: res.statusCode,
                            success: false,
                            data
                        })
                    }
                })
            })

            req.on('error', reject)

            if (body) req.write(JSON.stringify(body))

            req.end()
        })
    }

    get(endpoint) {
        return this.request('GET', endpoint)
    }

    post(endpoint, body) {
        return this.request('POST', endpoint, body)
    }

    put(endpoint, body) {
        return this.request('PUT', endpoint, body)
    }

    patch(endpoint, body) {
        return this.request('PATCH', endpoint, body)
    }

    delete(endpoint) {
        return this.request('DELETE', endpoint)
    }
}

const api = new ApiTest(
    'http://localhost:5001',
    process.env.API_TOKEN
)

async function main() {
    try {
        const users = await api.get('/api/users')
        console.log('Users:', users)

        const blogs = await api.get('/api/blogs')
        console.log('Blogs:', blogs)
    } catch (err) {
        console.error('API Test Error:', err.message)
    }
}

main()
