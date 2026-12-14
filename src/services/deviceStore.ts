import type {
  CalibrationConfig,
  DriverProfile,
  DrowsinessLogEvent,
  InputSourceMode,
  MonitoringSession,
} from '../types/telemetry';

export interface DeviceTelemetryStore {
  version: number;
  deviceId: string;
  activeDriverId: string;
  drivers: DriverProfile[];
  sessions: MonitoringSession[];
  events: DrowsinessLogEvent[];
  calibration: CalibrationConfig;
}

const STORAGE_KEY = 'vigilance_ear_device_store_v1';

export const DEFAULT_DEVICE_CALIBRATION: CalibrationConfig = {
  earThreshold: 0.21,
  closureDurationSec: 1.2,
  marThreshold: 0.58,
  yawnDurationSec: 1.4,
  pitchThresholdDeg: 18,
  perclosWindowSec: 60,
  perclosAlertPct: 25,
  alarmVolume: 0.7,
  audioEnabled: true,
  voiceEnabled: false,
};

let memoryFallbackStore: DeviceTelemetryStore | null = null;

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function createFreshDeviceStore(initialName = 'Driver'): DeviceTelemetryStore {
  const driverId = generateId('drv');
  const nowIso = new Date().toISOString();
  return {
    version: 1,
    deviceId: generateId('dev'),
    activeDriverId: driverId,
    drivers: [
      {
        id: driverId,
        name: initialName,
        licenseCode: 'LOCAL-01',
        vehicleUnit: 'This Device · Personal Cam',
        baselineEar: 0.3,
        createdAt: nowIso,
      },
    ],
    sessions: [],
    events: [],
    calibration: { ...DEFAULT_DEVICE_CALIBRATION },
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

function sanitizeCalibration(raw?: Partial<CalibrationConfig>): CalibrationConfig {
  const base = DEFAULT_DEVICE_CALIBRATION;
  const p = raw ?? {};
  return {
    earThreshold: Number(clampNum(p.earThreshold, 0.12, 0.35, base.earThreshold).toFixed(2)),
    closureDurationSec: Number(clampNum(p.closureDurationSec, 0.3, 4.0, base.closureDurationSec).toFixed(2)),
    marThreshold: Number(clampNum(p.marThreshold, 0.35, 1.0, base.marThreshold).toFixed(2)),
    yawnDurationSec: Number(clampNum(p.yawnDurationSec, 0.5, 4.0, base.yawnDurationSec).toFixed(2)),
    pitchThresholdDeg: Math.round(clampNum(p.pitchThresholdDeg, 8, 40, base.pitchThresholdDeg)),
    perclosWindowSec: Math.round(clampNum(p.perclosWindowSec, 15, 120, base.perclosWindowSec)),
    perclosAlertPct: Math.round(clampNum(p.perclosAlertPct, 10, 60, base.perclosAlertPct)),
    alarmVolume: Number(clampNum(p.alarmVolume, 0.05, 1.0, base.alarmVolume).toFixed(2)),
    audioEnabled: typeof p.audioEnabled === 'boolean' ? p.audioEnabled : base.audioEnabled,
    voiceEnabled: typeof p.voiceEnabled === 'boolean' ? p.voiceEnabled : base.voiceEnabled,
  };
}

function readStore(): DeviceTelemetryStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh = createFreshDeviceStore();
      writeStore(fresh);
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<DeviceTelemetryStore>;
    const drivers =
      Array.isArray(parsed.drivers) && parsed.drivers.length > 0
        ? parsed.drivers
        : createFreshDeviceStore().drivers;
    const activeDriverId =
      typeof parsed.activeDriverId === 'string' && drivers.some((d) => d.id === parsed.activeDriverId)
        ? parsed.activeDriverId
        : drivers[0].id;

    return {
      version: 1,
      deviceId: typeof parsed.deviceId === 'string' && parsed.deviceId ? parsed.deviceId : generateId('dev'),
      activeDriverId,
      drivers,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      calibration: sanitizeCalibration(parsed.calibration),
    };
  } catch {
    if (!memoryFallbackStore) {
      memoryFallbackStore = createFreshDeviceStore();
    }
    return memoryFallbackStore;
  }
}

function writeStore(store: DeviceTelemetryStore): void {
  memoryFallbackStore = store;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Keep in-memory fallback active if storage quota is exceeded or blocked
  }
}

export const deviceStore = {
  storageKey: STORAGE_KEY,

  load(): DeviceTelemetryStore {
    return readStore();
  },

  setActiveDriverId(driverId: string): DeviceTelemetryStore {
    const store = readStore();
    if (store.drivers.some((d) => d.id === driverId)) {
      store.activeDriverId = driverId;
      writeStore(store);
    }
    return store;
  },

  createDriver(payload: {
    name: string;
    licenseCode?: string;
    vehicleUnit?: string;
    baselineEar?: number;
  }): { driver: DriverProfile; store: DeviceTelemetryStore } {
    const store = readStore();
    const trimmedName = payload.name.trim();
    if (!trimmedName) {
      throw new Error('Driver name is required');
    }

    const driver: DriverProfile = {
      id: generateId('drv'),
      name: trimmedName,
      licenseCode: payload.licenseCode?.trim() || `LOCAL-${String(store.drivers.length + 1).padStart(2, '0')}`,
      vehicleUnit: payload.vehicleUnit?.trim() || 'This Device · Personal Cam',
      baselineEar:
        typeof payload.baselineEar === 'number' && Number.isFinite(payload.baselineEar)
          ? Number(Math.max(0.15, Math.min(0.45, payload.baselineEar)).toFixed(3))
          : 0.3,
      createdAt: new Date().toISOString(),
    };

    store.drivers = [driver, ...store.drivers];
    store.activeDriverId = driver.id;
    writeStore(store);
    return { driver, store };
  },

  updateDriver(
    id: string,
    payload: Partial<Pick<DriverProfile, 'name' | 'vehicleUnit' | 'licenseCode' | 'baselineEar'>>
  ): { driver: DriverProfile; store: DeviceTelemetryStore } {
    const store = readStore();
    const idx = store.drivers.findIndex((d) => d.id === id);
    if (idx === -1) {
      throw new Error('Driver profile not found on this device');
    }

    const nextName = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : undefined;
    const nextUnit =
      typeof payload.vehicleUnit === 'string' && payload.vehicleUnit.trim()
        ? payload.vehicleUnit.trim()
        : undefined;
    const nextLicense =
      typeof payload.licenseCode === 'string' && payload.licenseCode.trim()
        ? payload.licenseCode.trim()
        : undefined;
    const nextBaseline =
      typeof payload.baselineEar === 'number' && Number.isFinite(payload.baselineEar)
        ? Number(Math.max(0.15, Math.min(0.45, payload.baselineEar)).toFixed(3))
        : undefined;

    const updatedDriver: DriverProfile = {
      ...store.drivers[idx],
      ...(nextName !== undefined ? { name: nextName } : {}),
      ...(nextUnit !== undefined ? { vehicleUnit: nextUnit } : {}),
      ...(nextLicense !== undefined ? { licenseCode: nextLicense } : {}),
      ...(nextBaseline !== undefined ? { baselineEar: nextBaseline } : {}),
    };

    store.drivers[idx] = updatedDriver;

    // Propagate name & unit changes across all locally stored sessions and events for this user
    if (nextName !== undefined || nextUnit !== undefined) {
      store.sessions = store.sessions.map((s) =>
        s.driverId === id
          ? {
              ...s,
              ...(nextName !== undefined ? { driverName: nextName } : {}),
              ...(nextUnit !== undefined ? { vehicleUnit: nextUnit } : {}),
            }
          : s
      );
      store.events = store.events.map((e) =>
        e.driverId === id
          ? {
              ...e,
              ...(nextName !== undefined ? { driverName: nextName } : {}),
              ...(nextUnit !== undefined ? { vehicleUnit: nextUnit } : {}),
            }
          : e
      );
    }

    writeStore(store);
    return { driver: updatedDriver, store };
  },

  deleteDriver(id: string): DeviceTelemetryStore {
    const store = readStore();
    if (store.drivers.length <= 1) {
      return store;
    }
    store.drivers = store.drivers.filter((d) => d.id !== id);
    store.sessions = store.sessions.filter((s) => s.driverId !== id);
    store.events = store.events.filter((e) => e.driverId !== id);
    if (store.activeDriverId === id) {
      store.activeDriverId = store.drivers[0].id;
    }
    writeStore(store);
    return store;
  },

  startSession(payload: {
    driverId: string;
    sourceMode: InputSourceMode;
    earThreshold: number;
  }): { session: MonitoringSession; store: DeviceTelemetryStore } {
    const store = readStore();
    const driver = store.drivers.find((d) => d.id === payload.driverId) ?? store.drivers[0];
    const session: MonitoringSession = {
      id: generateId('ses'),
      driverId: driver.id,
      driverName: driver.name,
      vehicleUnit: driver.vehicleUnit,
      startedAt: new Date().toISOString(),
      endedAt: null,
      sourceMode: payload.sourceMode,
      totalBlinks: 0,
      alertCount: 0,
      criticalCount: 0,
      yawnCount: 0,
      minEar: Number(payload.earThreshold.toFixed(3)),
      avgEar: driver.baselineEar,
      peakPerclos: 0,
      earThreshold: payload.earThreshold,
    };

    store.sessions = [session, ...store.sessions].slice(0, 150);
    writeStore(store);
    return { session, store };
  },

  updateSession(
    id: string,
    patch: Partial<MonitoringSession>
  ): { session: MonitoringSession | null; store: DeviceTelemetryStore } {
    const store = readStore();
    const idx = store.sessions.findIndex((s) => s.id === id);
    if (idx === -1) return { session: null, store };

    const safeNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    const updated: MonitoringSession = {
      ...store.sessions[idx],
      ...(patch.endedAt !== undefined ? { endedAt: patch.endedAt } : {}),
      ...(safeNum(patch.totalBlinks) ? { totalBlinks: Math.max(0, Math.round(patch.totalBlinks)) } : {}),
      ...(safeNum(patch.alertCount) ? { alertCount: Math.max(0, Math.round(patch.alertCount)) } : {}),
      ...(safeNum(patch.criticalCount) ? { criticalCount: Math.max(0, Math.round(patch.criticalCount)) } : {}),
      ...(safeNum(patch.yawnCount) ? { yawnCount: Math.max(0, Math.round(patch.yawnCount)) } : {}),
      ...(safeNum(patch.minEar) ? { minEar: Number(patch.minEar.toFixed(3)) } : {}),
      ...(safeNum(patch.avgEar) ? { avgEar: Number(patch.avgEar.toFixed(3)) } : {}),
      ...(safeNum(patch.peakPerclos) ? { peakPerclos: Number(patch.peakPerclos.toFixed(1)) } : {}),
    };
    store.sessions[idx] = updated;
    writeStore(store);
    return { session: updated, store };
  },

  createEvent(payload: Omit<DrowsinessLogEvent, 'id'>): {
    event: DrowsinessLogEvent;
    store: DeviceTelemetryStore;
  } {
    const store = readStore();
    const driver = store.drivers.find((d) => d.id === payload.driverId) ?? store.drivers[0];
    const event: DrowsinessLogEvent = {
      ...payload,
      id: generateId('evt'),
      driverId: driver.id,
      driverName: driver.name,
      vehicleUnit: driver.vehicleUnit,
      earValue: Number((Number.isFinite(payload.earValue) ? payload.earValue : 0).toFixed(3)),
      marValue: Number((Number.isFinite(payload.marValue) ? payload.marValue : 0).toFixed(3)),
      perclos: Number((Number.isFinite(payload.perclos) ? payload.perclos : 0).toFixed(1)),
      headPitch: Number((Number.isFinite(payload.headPitch) ? payload.headPitch : 0).toFixed(1)),
      durationMs: Math.max(0, Math.round(Number.isFinite(payload.durationMs) ? payload.durationMs : 0)),
    };

    store.events = [event, ...store.events].slice(0, 600);
    writeStore(store);
    return { event, store };
  },

  deleteEvent(id: string): DeviceTelemetryStore {
    const store = readStore();
    store.events = store.events.filter((e) => e.id !== id);
    writeStore(store);
    return store;
  },

  clearEvents(driverId?: string): DeviceTelemetryStore {
    const store = readStore();
    if (driverId && driverId !== 'all') {
      store.events = store.events.filter((e) => e.driverId !== driverId);
    } else {
      store.events = [];
    }
    writeStore(store);
    return store;
  },

  /**
   * Starts a completely clean, empty log (clearing both events and sessions)
   * either for a specific driver profile or across this entire device.
   */
  startFreshLog(driverId?: string): DeviceTelemetryStore {
    const store = readStore();
    if (driverId && driverId !== 'all') {
      store.events = store.events.filter((e) => e.driverId !== driverId);
      store.sessions = store.sessions.filter((s) => s.driverId !== driverId);
    } else {
      store.events = [];
      store.sessions = [];
    }
    writeStore(store);
    return store;
  },

  /**
   * Resets this device to a completely new personal profile and blank logbook.
   */
  resetDeviceWithNewUser(name: string, vehicleUnit?: string): DeviceTelemetryStore {
    const current = readStore();
    const fresh = createFreshDeviceStore(name.trim() || 'Driver');
    if (vehicleUnit?.trim()) {
      fresh.drivers[0].vehicleUnit = vehicleUnit.trim();
    }
    fresh.calibration = current.calibration;
    writeStore(fresh);
    return fresh;
  },

  saveCalibration(calibration: CalibrationConfig): DeviceTelemetryStore {
    const store = readStore();
    store.calibration = sanitizeCalibration(calibration);
    writeStore(store);
    return store;
  },
};
