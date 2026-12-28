jest.mock('expo-file-system/legacy', () => ({
  readAsStringAsync: jest.fn(),
}));

import { Image } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import {
  loadBundledMapLibreJs,
  resetBundledMapLibreJsForTests,
} from '../mapLibreBundle';

describe('loadBundledMapLibreJs', () => {
  const fetchMock = jest.fn();
  const readAsStringAsync = FileSystem.readAsStringAsync as jest.Mock;

  beforeEach(() => {
    resetBundledMapLibreJsForTests();
    fetchMock.mockReset();
    readAsStringAsync.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(Image, 'resolveAssetSource').mockReturnValue({
      uri: 'file://maplibre-gl.html',
      width: 0,
      height: 0,
      scale: 1,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads the in-app MapLibre bundle once', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      text: async () => 'var maplibregl = {}; </script>',
    });

    await expect(loadBundledMapLibreJs()).resolves.toBe(
      'var maplibregl = {}; <\\/script>'
    );
    await expect(loadBundledMapLibreJs()).resolves.toContain('maplibregl');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries after a failed read', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      text: async () => '',
    });
    readAsStringAsync
      .mockRejectedValueOnce(new Error('missing'))
      .mockResolvedValueOnce('window.maplibregl = {};');

    await expect(loadBundledMapLibreJs()).rejects.toThrow('missing');
    await expect(loadBundledMapLibreJs()).resolves.toContain('maplibregl');
  });
});
