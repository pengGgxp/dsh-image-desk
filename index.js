import { register } from './tools.js'
import { listModels } from './api.js'
import { createSettings, SettingsError } from './settings.js'

export const inject = ['tools', 'attachments', 'credentials', 'connection']

export function apply(ctx) {
  const settings = createSettings(ctx.credentials, listModels)
  register(ctx, settings.snapshot, settings.selection)
  // HostConnectionService owns this registration and disposes it with this fiber.
  ctx.connection.rpc.handle('/image-desk', async (action, input, signal, peer) => {
    try {
      if (peer?.principal?.kind !== 'owner' || !['get', 'save', 'list'].includes(action)) {
        throw new SettingsError('无权执行此操作。')
      }
      return { ok: true, value: await settings[action](input) }
    } catch (error) {
      const message = error instanceof SettingsError ? error.message : '生图设置操作失败。'
      return { ok: false, error: { code: 'image-desk/settings', message, details: {} } }
    }
  })
}
