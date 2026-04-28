export type ItemType = 'long' | 'short'

export interface FileEntry {
  id: string
  name: string
  title: string
  folder: string
  path: string
  modifiedAt: number
  size: number
}

export interface ServerEntry {
  id: string
  name: string
  url: string
  key: string
}

export interface Section {
  heading: string
  content: string
}

type QAStatus = 'pending' | 'ready'

export interface QA {
  id: string
  title: string
  question: string
  answer: string
  status: QAStatus
  createdAt: number
  // Purged on next loadItems() — use for error states and anything we don't
  // want to survive an app restart.
  transient?: boolean
}

export interface Item {
  id: string
  title: string
  type: ItemType
  sections: Section[]
  createdAt: number
  lastActiveAt?: number
  qas?: QA[]
}
