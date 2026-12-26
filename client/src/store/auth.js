import { create } from 'zustand'
import { toast } from 'sonner'
import { authApi, errorMessage } from '../services/auth.js'

const guest = { expired: false, user: null, token: null, status: 'ready' }

// Only keep the Bearer token in memory. A reload checks the HttpOnly cookie.
export const useAuth = create((set, get) => ({
  ...guest,
  status: 'checking',
  async restore() {
    set({ status: 'checking' })
    try {
      const { data } = await authApi.restore()
      set({ ...guest, user: data.user, token: data.token ?? null, expired: !!data.expired })
    } catch {
      set({ status: 'unavailable' })
    }
  },
  async submit(mode, input) {
    const { data } = await authApi[mode](input)
    if (mode === 'signup') {
      toast.success('Account created. Log in to continue.')
      return
    }
    set({ token: data.token, user: data.user, expired: false })
    toast.success('Logged in.')
  },
  async request(operation) {
    const { token } = get()
    try {
      const { data } = await authApi[operation](token)
      if (get().token !== token) return
      if (operation === 'logout') {
        set(guest)
        toast.success('Logged out.')
      } else if (operation === 'me') {
        set({ user: data.user })
      } else if (operation === 'adminAccess' && data.access === 'granted') {
        toast.success('Admin access verified.')
      }
      return data
    } catch (error) {
      if (get().token !== token) return
      if (error.response?.status === 401) {
        set({ ...guest, expired: true })
      } else {
        toast.error(errorMessage(error))
      }
    }
  },
}))
