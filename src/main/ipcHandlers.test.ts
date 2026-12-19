// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { IPC_EVENTS } from '../shared/ipcEvents.js';

const hoisted = vi.hoisted(() => ({
  handlers: new Map<string, (...args: never[]) => unknown>(),
  windows: [] as Array<{ webContents: { send: ReturnType<typeof vi.fn> } }>,
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: never[]) => unknown) => {
      hoisted.handlers.set(channel, fn);
    },
    on: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => hoisted.windows },
}));

import { registerIpcHandlers } from './ipcHandlers.js';

describe('registerIpcHandlers CONFIG_SET', () => {
  const updated = { threshold: 0.3 };
  const configStore = { setAll: vi.fn(), getAll: vi.fn(() => updated) };

  beforeEach(() => {
    hoisted.handlers.clear();
    hoisted.windows = [
      { webContents: { send: vi.fn() } },
      { webContents: { send: vi.fn() } },
      { webContents: { send: vi.fn() } },
    ];
    registerIpcHandlers(configStore as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('送信元のウィンドウには CONFIG_UPDATED を送らず、他のウィンドウには送ること', async () => {
    const handler = hoisted.handlers.get(IPC_EVENTS.CONFIG_SET) as (e: unknown, c: unknown) => Promise<unknown>;
    const result = await handler({ sender: hoisted.windows[1].webContents }, { threshold: 0.3 });
    expect(result).toEqual({ success: true });
    expect(configStore.setAll).toHaveBeenCalledWith({ threshold: 0.3 });
    expect(hoisted.windows[1].webContents.send).not.toHaveBeenCalled();
    expect(hoisted.windows[0].webContents.send).toHaveBeenCalledWith(IPC_EVENTS.CONFIG_UPDATED, updated);
    expect(hoisted.windows[2].webContents.send).toHaveBeenCalledWith(IPC_EVENTS.CONFIG_UPDATED, updated);
  });
});
