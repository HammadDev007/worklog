import type { WorklogApi } from '../shared/api'

declare global {
  interface Window {
    worklog: WorklogApi
  }
}

export {}
