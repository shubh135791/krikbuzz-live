import axios from 'axios'

const api = axios.create({ baseURL: '/api', timeout: 15000 })
const bearer = token => ({ headers: { Authorization: 'Bearer ' + token } })

export const authApi = {
  restore: () => api.get('/auth/session', { headers: { 'X-Krikbuzz-Client': 'web' } }),
  login: input => api.post('/auth/login', input),
  signup: input => api.post('/auth/signup', input),
  me: token => api.get('/auth/me', bearer(token)),
  logout: token => api.post('/auth/logout', null, bearer(token)),
  simulate: token => api.post('/matches/demo/simulate', {}, bearer(token)),
  myPicks: (id, token) => api.get('/matches/' + encodeURIComponent(id) + '/predictions', bearer(token)),
  predict: (id, token, pick) => api.post('/matches/' + encodeURIComponent(id) + '/predictions', pick, bearer(token)),
  adminAccess: token => api.get('/admin/access', bearer(token)),
}

export function errorMessage(error) {
  return error.response?.data?.error || 'Could not reach the server. Check your connection and try again.'
}
