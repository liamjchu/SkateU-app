import { Alert, Linking } from 'react-native';
import { goToMyLocation } from '../goToMyLocation';
import { getExpoLocation } from '../expoLocation';
import { readUserCoordinates } from '../readUserCoordinates';
import { useLocationStore } from '../../store/locationStore';

jest.mock('../expoLocation', () => ({
  getExpoLocation: jest.fn(),
}));

jest.mock('../readUserCoordinates', () => ({
  readUserCoordinates: jest.fn(),
}));

const getExpoLocationMock = getExpoLocation as jest.MockedFunction<
  typeof getExpoLocation
>;
const readUserCoordinatesMock = readUserCoordinates as jest.MockedFunction<
  typeof readUserCoordinates
>;

describe('goToMyLocation', () => {
  const requestPermission = jest.fn();
  const onGoToLocation = jest.fn();
  const hasServicesEnabledAsync = jest.fn();
  const getForegroundPermissionsAsync = jest.fn();

  beforeEach(() => {
    requestPermission.mockReset();
    onGoToLocation.mockReset();
    hasServicesEnabledAsync.mockReset();
    getForegroundPermissionsAsync.mockReset();
    readUserCoordinatesMock.mockReset();
    useLocationStore.setState({
      coords: null,
      status: 'idle',
      updatedAt: null,
    });
    hasServicesEnabledAsync.mockResolvedValue(true);
    getExpoLocationMock.mockReturnValue({
      hasServicesEnabledAsync,
      getForegroundPermissionsAsync,
    } as unknown as ReturnType<typeof getExpoLocation>);
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('centers the map when coordinates are already available', async () => {
    await goToMyLocation({
      status: 'ready',
      hasCoords: true,
      requestPermission,
      onGoToLocation,
    });

    expect(onGoToLocation).toHaveBeenCalledTimes(1);
    expect(getForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asks the user to enable Location Services when they are off', async () => {
    hasServicesEnabledAsync.mockResolvedValue(false);

    await goToMyLocation({
      status: 'unavailable',
      hasCoords: false,
      requestPermission,
      onGoToLocation,
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Location is off',
      'Turn on Location Services to see where you are on the map.',
      expect.any(Array)
    );
    const buttons = (Alert.alert as jest.Mock).mock.calls[0]?.[2] as {
      text: string;
      onPress?: () => void;
    }[];
    buttons.find((button) => button.text === 'Open Settings')?.onPress?.();
    expect(Linking.openSettings).toHaveBeenCalled();
    expect(onGoToLocation).not.toHaveBeenCalled();
  });

  it('reads a GPS fix when permission is already granted but coords are missing', async () => {
    getForegroundPermissionsAsync.mockResolvedValue({
      granted: true,
      canAskAgain: true,
    });
    readUserCoordinatesMock.mockResolvedValue({
      latitude: 37.77,
      longitude: -122.42,
      accuracy: 8,
    });

    await goToMyLocation({
      status: 'denied',
      hasCoords: false,
      requestPermission,
      onGoToLocation,
    });

    expect(requestPermission).not.toHaveBeenCalled();
    expect(useLocationStore.getState().coords).toEqual({
      latitude: 37.77,
      longitude: -122.42,
      accuracy: 8,
    });
    expect(onGoToLocation).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('requests permission when the system will ask again', async () => {
    getForegroundPermissionsAsync
      .mockResolvedValueOnce({
        granted: false,
        canAskAgain: true,
      })
      .mockResolvedValueOnce({
        granted: true,
        canAskAgain: true,
      })
      .mockResolvedValueOnce({
        granted: false,
        canAskAgain: true,
      });
    requestPermission.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    readUserCoordinatesMock.mockResolvedValue({
      latitude: 37.77,
      longitude: -122.42,
      accuracy: 8,
    });

    await goToMyLocation({
      status: 'denied',
      hasCoords: false,
      requestPermission,
      onGoToLocation,
    });
    useLocationStore.setState({
      coords: null,
      status: 'idle',
      updatedAt: null,
    });
    await goToMyLocation({
      status: 'denied',
      hasCoords: false,
      requestPermission,
      onGoToLocation,
    });

    expect(requestPermission).toHaveBeenCalledTimes(2);
    expect(onGoToLocation).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('opens Settings when permission cannot be requested again', async () => {
    getForegroundPermissionsAsync.mockResolvedValue({
      granted: false,
      canAskAgain: false,
    });

    await goToMyLocation({
      status: 'denied',
      hasCoords: false,
      requestPermission,
      onGoToLocation,
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Location permission needed',
      'Allow location access in Settings to show where you are on the map.',
      expect.any(Array)
    );
  });
});
