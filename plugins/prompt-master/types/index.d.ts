export type Status = 'idle' | 'context' | 'asking' | 'rewriting'

declare module 'claude-code' {
  interface PluginState {
    'prompt-master': { status: Status; original: string | null }
  }
}
