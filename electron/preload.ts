// Preload bridge. The renderer gets two functions, `call` and `on`, typed by src/shared/contract.ts,
// and never touches Node, Electron or the database.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { API_CHANNEL, EVENT_PREFIX, type SpideyBridge } from '../src/shared/contract'

const bridge: SpideyBridge = {
  call: (name, ...input) => ipcRenderer.invoke(API_CHANNEL, name, input[0]),
  on: (event, listener) => {
    const channel = EVENT_PREFIX + event
    const handler = (_event: IpcRendererEvent, payload: Parameters<typeof listener>[0]): void => listener(payload)
    ipcRenderer.on(channel, handler)
    return () => {
      ipcRenderer.removeListener(channel, handler)
    }
  }
}

contextBridge.exposeInMainWorld('spidey', bridge)
