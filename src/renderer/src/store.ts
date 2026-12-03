import { create } from 'zustand'
import type { Snapshot } from '@shared/types'
import { errorMessage, unwrap } from './lib/api'

interface AppState {
  snapshot: Snapshot | null
  ready: boolean
  error: string | null
  refresh: () => Promise<void>
  setSnapshot: (snapshot: Snapshot) => void
}

export const useAppStore = create<AppState>((set) => ({
  snapshot: null,
  ready: false,
  error: null,
  refresh: async () => {
    try {
      const snapshot = await unwrap(window.worklog.state())
      set({ snapshot, ready: true, error: null })
    } catch (error) {
      set({ error: errorMessage(error), ready: true })
    }
  },
  setSnapshot: (snapshot) => set({ snapshot, ready: true, error: null })
}))

export type ToastKind = 'info' | 'success' | 'error'

export interface ToastItem {
  id: number
  message: string
  kind: ToastKind
}

interface ToastState {
  items: ToastItem[]
  push: (message: string, kind: ToastKind) => void
  dismiss: (id: number) => void
}

let toastId = 0

export const useToastStore = create<ToastState>((set, get) => ({
  items: [],
  push: (message, kind) => {
    const id = ++toastId
    set({ items: [...get().items, { id, message, kind }] })
    setTimeout(() => get().dismiss(id), 4200)
  },
  dismiss: (id) => set({ items: get().items.filter((item) => item.id !== id) })
}))

export const toast = {
  info: (message: string) => useToastStore.getState().push(message, 'info'),
  success: (message: string) => useToastStore.getState().push(message, 'success'),
  error: (message: string) => useToastStore.getState().push(message, 'error')
}
