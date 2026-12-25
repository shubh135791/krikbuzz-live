import axios from 'axios'

const api = axios.create({ baseURL: '/api/matches', timeout: 10000 })
const path = id => '/' + encodeURIComponent(id) + '/wicket-push'

export const wicketPushApi = {
  config: async (id, signal) => (await api.get(path(id), { signal })).data,
  status: async (id, subscription, signal) =>
    (await api.post(path(id) + '/status', subscription.toJSON(), { signal })).data.enabled,
  enable: (id, subscription) => api.put(path(id), subscription.toJSON()),
  disable: (id, subscription) => api.delete(path(id), { data: subscription.toJSON() }),
}
