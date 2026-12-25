export type AuthProvider = 'google' | 'github' | 'session'

export interface TermixAppDefinition {
  id: string
  command: string
  name: string
  url: string
  allowedHosts: string[]
  requiresAuth: boolean
  provider: AuthProvider
}

export const TERMIX_APPS: TermixAppDefinition[] = [
  {
    id: 'google',
    command: '/google',
    name: 'Google',
    url: 'https://www.google.com',
    allowedHosts: ['www.google.com', 'google.com', 'accounts.google.com'],
    requiresAuth: false,
    provider: 'google',
  },
  {
    id: 'gmail',
    command: '/gmail',
    name: 'Gmail',
    url: 'https://mail.google.com',
    allowedHosts: ['mail.google.com', 'accounts.google.com', 'www.google.com'],
    requiresAuth: true,
    provider: 'google',
  },
  {
    id: 'chatgpt',
    command: '/chatgpt',
    name: 'ChatGPT',
    url: 'https://chatgpt.com',
    allowedHosts: ['chatgpt.com', 'auth.openai.com', 'auth0.openai.com', 'chat.openai.com'],
    requiresAuth: true,
    provider: 'session',
  },
  {
    id: 'googlemap',
    command: '/googlemap',
    name: 'Google Maps',
    url: 'https://www.google.com/maps',
    allowedHosts: ['www.google.com', 'maps.google.com', 'accounts.google.com'],
    requiresAuth: false,
    provider: 'google',
  },
  {
    id: 'youtube',
    command: '/youtube',
    name: 'YouTube',
    url: 'https://www.youtube.com',
    allowedHosts: ['www.youtube.com', 'youtube.com', 'accounts.google.com'],
    requiresAuth: false,
    provider: 'google',
  },
  {
    id: 'github',
    command: '/github',
    name: 'GitHub',
    url: 'https://github.com',
    allowedHosts: ['github.com', 'www.github.com'],
    requiresAuth: true,
    provider: 'github',
  },
]

export function findAppByCommand(command: string): TermixAppDefinition | undefined {
  const normalized = command.trim().toLowerCase()
  return TERMIX_APPS.find((app) => app.command === normalized || app.id === normalized.replace(/^\//, ''))
}

export function validateAppUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') {
      return null
    }
    const isKnownHost = TERMIX_APPS.some((app) => app.allowedHosts.includes(parsed.hostname))
    return isKnownHost ? parsed : null
  } catch {
    return null
  }
}
