import {
	type EvenAppBridge,
	type EvenHubEvent,
	ImuReportPace,
	OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import {
	getItem as persistGet,
	removeItem as persistRemove,
	setItem as persistSet,
} from '../persistence'

const PITCH_AXIS_KEY = 'head-gesture:pitch-axis'
const PITCH_SIGN_DOWN_KEY = 'head-gesture:pitch-sign-down'
const LOOK_UP_ENABLED_KEY = 'head-gesture:look-up-enabled'
const LOOK_DOWN_ENABLED_KEY = 'head-gesture:look-down-enabled'

type Vec3 = { x: number; y: number; z: number }

export type ImuSample = { t: number } & Vec3

type Axis = 'x' | 'y' | 'z'

type DirectionConfig = {
	axis: Axis
	/** Sign that rawDelta[axis] takes when the user looks DOWN. +1 or -1. */
	signDown: 1 | -1
}

type Direction = 'up' | 'down'

type TiltEvent = {
	t: number
	deg: number
	smoothed: Vec3
	neutral: Vec3
	rawDelta: Vec3
	/** Present only when direction has been configured. */
	direction?: Direction
}

type DetectorCallbacks = {
	onTilt?: (e: TiltEvent) => void
	onLookUp?: (e: TiltEvent) => void
	onLookDown?: (e: TiltEvent) => void
	onReset?: () => void
	onCalibrated?: (neutral: Vec3) => void
}

const HEAD_GESTURE_CONSTANTS = {
	CAL_MS: 3_000,
	SMOOTH_TAU_MS: 500,
	THRESHOLD_DEG: 20,
	DWELL_MS: 500,
	COOLDOWN_MS: 1_500,
	RESET_DEADBAND_DEG: 8,
	PACE: ImuReportPace.P100,
} as const

type ArmState = 'idle' | 'rising' | 'fired' | 'cooldown'

class HeadGestureDetector {
	private calibrating = false
	private calStart = 0
	private calSum: Vec3 = { x: 0, y: 0, z: 0 }
	private calCount = 0
	private neutral: Vec3 | null = null

	private smoothed: Vec3 | null = null
	private lastT: number | null = null

	private armState: ArmState = 'idle'
	private risingSince = 0
	private cooldownUntil = 0

	private readonly cb: DetectorCallbacks
	private direction: DirectionConfig | null = null

	constructor(cb: DetectorCallbacks = {}) {
		this.cb = cb
	}

	setDirection(cfg: DirectionConfig | null): void {
		this.direction = cfg
	}

	getDirection(): DirectionConfig | null {
		return this.direction
	}

	beginCalibration(nowMs: number): void {
		this.calibrating = true
		this.calStart = nowMs
		this.calSum = { x: 0, y: 0, z: 0 }
		this.calCount = 0
		this.neutral = null
		this.smoothed = null
		this.lastT = null
		this.armState = 'idle'
		this.cooldownUntil = 0
	}

	reset(): void {
		this.calibrating = false
		this.neutral = null
		this.smoothed = null
		this.lastT = null
		this.armState = 'idle'
		this.cooldownUntil = 0
		this.cb.onReset?.()
	}

	isCalibrated(): boolean {
		return this.neutral !== null
	}

	getNeutral(): Vec3 | null {
		return this.neutral
	}

	push(sample: ImuSample): void {
		if (this.calibrating) {
			this.calSum.x += sample.x
			this.calSum.y += sample.y
			this.calSum.z += sample.z
			this.calCount += 1
			const elapsed = sample.t - this.calStart
			if (elapsed >= HEAD_GESTURE_CONSTANTS.CAL_MS && this.calCount >= 5) {
				const n = this.calCount
				this.neutral = {
					x: this.calSum.x / n,
					y: this.calSum.y / n,
					z: this.calSum.z / n,
				}
				this.smoothed = { ...this.neutral }
				this.lastT = sample.t
				this.calibrating = false
				this.cb.onCalibrated?.(this.neutral)
			}
			return
		}

		if (!this.neutral) return

		if (this.smoothed === null || this.lastT === null) {
			this.smoothed = { x: sample.x, y: sample.y, z: sample.z }
			this.lastT = sample.t
		} else {
			const dt = Math.max(1, sample.t - this.lastT)
			const alpha = dt / (HEAD_GESTURE_CONSTANTS.SMOOTH_TAU_MS + dt)
			this.smoothed.x += alpha * (sample.x - this.smoothed.x)
			this.smoothed.y += alpha * (sample.y - this.smoothed.y)
			this.smoothed.z += alpha * (sample.z - this.smoothed.z)
			this.lastT = sample.t
		}

		const deg = angleBetweenDeg(this.smoothed, this.neutral)
		const t = sample.t

		switch (this.armState) {
			case 'idle':
				if (deg >= HEAD_GESTURE_CONSTANTS.THRESHOLD_DEG) {
					this.armState = 'rising'
					this.risingSince = t
				}
				break
			case 'rising':
				if (deg < HEAD_GESTURE_CONSTANTS.THRESHOLD_DEG) {
					this.armState = 'idle'
				} else if (t - this.risingSince >= HEAD_GESTURE_CONSTANTS.DWELL_MS) {
					this.armState = 'fired'
					this.cooldownUntil = t + HEAD_GESTURE_CONSTANTS.COOLDOWN_MS
					const rawDelta: Vec3 = {
						x: sample.x - this.neutral.x,
						y: sample.y - this.neutral.y,
						z: sample.z - this.neutral.z,
					}
					let direction: Direction | undefined
					if (this.direction) {
						const signed = rawDelta[this.direction.axis] * this.direction.signDown
						direction = signed > 0 ? 'down' : 'up'
					}
					const evt: TiltEvent = {
						t,
						deg,
						smoothed: { ...this.smoothed },
						neutral: { ...this.neutral },
						rawDelta,
						direction,
					}
					this.cb.onTilt?.(evt)
					if (direction === 'down') this.cb.onLookDown?.(evt)
					else if (direction === 'up') this.cb.onLookUp?.(evt)
				}
				break
			case 'fired':
				if (t >= this.cooldownUntil) this.armState = 'cooldown'
				break
			case 'cooldown':
				if (deg < HEAD_GESTURE_CONSTANTS.RESET_DEADBAND_DEG) {
					this.armState = 'idle'
				}
				break
		}
	}
}

function angleBetweenDeg(a: Vec3, b: Vec3): number {
	const dot = a.x * b.x + a.y * b.y + a.z * b.z
	const magA = Math.hypot(a.x, a.y, a.z)
	const magB = Math.hypot(b.x, b.y, b.z)
	if (magA < 1e-6 || magB < 1e-6) return 0
	const cos = Math.max(-1, Math.min(1, dot / (magA * magB)))
	return (Math.acos(cos) * 180) / Math.PI
}

type ControllerCallbacks = {
	onTilt?: (e: TiltEvent) => void
	onLookUp?: (e: TiltEvent) => void
	onLookDown?: (e: TiltEvent) => void
	onSample?: (s: ImuSample) => void
	onCalibrated?: (neutral: Vec3) => void
	onWearOn?: () => void
}

export class HeadGesturesController {
	private readonly detector: HeadGestureDetector
	private unsubscribe: (() => void) | null = null
	private streaming = false
	private lookUpEnabled = false
	private lookDownEnabled = false
	private active = false
	private detectionSuspended = false
	private wearing = false
	private disposed = false
	private sampleCount = 0
	private readonly sampleListeners = new Set<(s: ImuSample) => void>()

	private readonly bridge: EvenAppBridge
	private readonly cb: ControllerCallbacks

	constructor(bridge: EvenAppBridge, cb: ControllerCallbacks = {}) {
		this.bridge = bridge
		this.cb = cb
		this.detector = new HeadGestureDetector({
			onTilt: (e) => this.cb.onTilt?.(e),
			onLookUp: (e) => {
				if (this.lookUpEnabled) this.cb.onLookUp?.(e)
			},
			onLookDown: (e) => {
				if (this.lookDownEnabled) this.cb.onLookDown?.(e)
			},
			onCalibrated: (n) => this.cb.onCalibrated?.(n),
		})
		const stored = loadDirection()
		if (stored) this.detector.setDirection(stored)
	}

	setDirection(cfg: DirectionConfig | null): void {
		this.detector.setDirection(cfg)
		if (cfg) saveDirection(cfg)
		else clearDirection()
	}

	getDirection(): DirectionConfig | null {
		return this.detector.getDirection()
	}

	pushSample(sample: ImuSample): void {
		this.detector.push(sample)
	}

	subscribeSample(listener: (s: ImuSample) => void): () => void {
		this.sampleListeners.add(listener)
		return () => this.sampleListeners.delete(listener)
	}

	suspendDetection(on: boolean): void {
		this.detectionSuspended = on
	}

	async setLookUpEnabled(on: boolean): Promise<void> {
		if (this.disposed || on === this.lookUpEnabled) return
		this.lookUpEnabled = on
		saveToggle(LOOK_UP_ENABLED_KEY, on)
		await this.reconcileStream()
	}

	async setLookDownEnabled(on: boolean): Promise<void> {
		if (this.disposed || on === this.lookDownEnabled) return
		this.lookDownEnabled = on
		saveToggle(LOOK_DOWN_ENABLED_KEY, on)
		await this.reconcileStream()
	}

	async setActive(on: boolean): Promise<void> {
		if (this.disposed || on === this.active) return
		this.active = on
		await this.reconcileStream()
	}

	isActive(): boolean {
		return this.active
	}

	isLookUpEnabled(): boolean {
		return this.lookUpEnabled
	}

	isLookDownEnabled(): boolean {
		return this.lookDownEnabled
	}

	isCalibrated(): boolean {
		return this.detector.isCalibrated()
	}

	getSampleCount(): number {
		return this.sampleCount
	}

	async hydrateFromPersistence(): Promise<void> {
		this.lookUpEnabled = loadToggle(LOOK_UP_ENABLED_KEY)
		this.lookDownEnabled = loadToggle(LOOK_DOWN_ENABLED_KEY)
		await this.reconcileStream()
	}

	async dispose(): Promise<void> {
		this.disposed = true
		this.lookUpEnabled = false
		this.lookDownEnabled = false
		await this.stopStream()
	}

	private async reconcileStream(): Promise<void> {
		const needed =
			this.active && (this.lookUpEnabled || this.lookDownEnabled)
		if (needed && !this.streaming) await this.startStream()
		else if (!needed && this.streaming) await this.stopStream()
	}

	private async startStream(): Promise<void> {
		if (this.streaming) return
		this.unsubscribe = this.bridge.onEvenHubEvent((e) => this.onEvent(e))
		try {
			const ok = await this.bridge.imuControl(
				true,
				HEAD_GESTURE_CONSTANTS.PACE,
			)
			if (!ok) {
				console.warn('[head-gestures] imuControl(true) returned false')
			}
		} catch (err) {
			console.warn('[head-gestures] imuControl threw', err)
		}
		this.streaming = true
		this.wearing = false
		this.sampleCount = 0
		this.detector.reset()
	}

	private async stopStream(): Promise<void> {
		if (!this.streaming) return
		this.streaming = false
		this.unsubscribe?.()
		this.unsubscribe = null
		try {
			await this.bridge.imuControl(false, HEAD_GESTURE_CONSTANTS.PACE)
		} catch (err) {
			console.warn('[head-gestures] imuControl(false) threw', err)
		}
	}

	private onEvent(event: EvenHubEvent): void {
		const imu = event.sysEvent?.imuData
		if (!imu) return
		const type = event.sysEvent?.eventType
		if (type !== undefined && type !== OsEventTypeList.IMU_DATA_REPORT) return
		const sample: ImuSample = {
			t: performance.now(),
			x: Number(imu.x ?? 0),
			y: Number(imu.y ?? 0),
			z: Number(imu.z ?? 0),
		}
		if (!this.wearing) {
			this.wearing = true
			this.detector.beginCalibration(sample.t)
			this.cb.onWearOn?.()
		}
		this.sampleCount += 1
		this.cb.onSample?.(sample)
		for (const listener of this.sampleListeners) listener(sample)
		if (!this.detectionSuspended) this.detector.push(sample)
	}
}

function loadToggle(key: string): boolean {
	return persistGet(key) === '1'
}

function saveToggle(key: string, value: boolean): void {
	if (value) persistSet(key, '1')
	else persistRemove(key)
}

function loadDirection(): DirectionConfig | null {
	const axis = persistGet(PITCH_AXIS_KEY)
	const sign = persistGet(PITCH_SIGN_DOWN_KEY)
	if (axis !== 'x' && axis !== 'y' && axis !== 'z') return null
	const signDown = sign === '1' ? 1 : sign === '-1' ? -1 : null
	if (signDown === null) return null
	return { axis, signDown }
}

function saveDirection(cfg: DirectionConfig): void {
	persistSet(PITCH_AXIS_KEY, cfg.axis)
	persistSet(PITCH_SIGN_DOWN_KEY, String(cfg.signDown))
}

function clearDirection(): void {
	persistRemove(PITCH_AXIS_KEY)
	persistRemove(PITCH_SIGN_DOWN_KEY)
}

type CalibrationPhase =
	| 'idle'
	| 'neutral'
	| 'between-neutral-down'
	| 'down'
	| 'between-down-up'
	| 'up'
	| 'done'
	| 'failed'

export type CalibrationState = {
	phase: CalibrationPhase
	/** Progress through the current hold, 0..1. */
	holdProgress: number
	result?: DirectionConfig
	error?: string
}

type CalibrationCallbacks = {
	onStateChange?: (state: CalibrationState) => void
}

const DIRECTION_CALIBRATION = {
	HOLD_MS: 2_000,
	REST_MS: 1_000,
	MIN_SAMPLES_PER_HOLD: 5,
} as const

/**
 * Pure direction-calibration state machine. Feed it samples via push(); it
 * walks through neutral -> down -> up holds and resolves with a DirectionConfig.
 * The UI layer drives the prompts based on the emitted CalibrationState.
 */
export class DirectionCalibrator {
	private state: CalibrationState = { phase: 'idle', holdProgress: 0 }
	private phaseStart = 0
	private sum: Vec3 = { x: 0, y: 0, z: 0 }
	private count = 0
	private neutral: Vec3 | null = null
	private down: Vec3 | null = null
	private readonly cb: CalibrationCallbacks

	constructor(cb: CalibrationCallbacks = {}) {
		this.cb = cb
	}

	getState(): CalibrationState {
		return this.state
	}

	start(nowMs: number): void {
		this.resetAccum()
		this.neutral = null
		this.down = null
		this.phaseStart = nowMs
		this.setState({ phase: 'neutral', holdProgress: 0 })
	}

	cancel(): void {
		this.setState({ phase: 'idle', holdProgress: 0 })
	}

	push(sample: ImuSample): void {
		const phase = this.state.phase
		const { HOLD_MS, REST_MS, MIN_SAMPLES_PER_HOLD } = DIRECTION_CALIBRATION

		if (phase === 'neutral' || phase === 'down' || phase === 'up') {
			this.sum.x += sample.x
			this.sum.y += sample.y
			this.sum.z += sample.z
			this.count += 1
			const elapsed = sample.t - this.phaseStart
			const progress = Math.min(1, elapsed / HOLD_MS)
			this.setState({ phase, holdProgress: progress, result: this.state.result })
			if (elapsed >= HOLD_MS && this.count >= MIN_SAMPLES_PER_HOLD) {
				const avg = this.averageAndReset()
				if (phase === 'neutral') {
					this.neutral = avg
					this.phaseStart = sample.t
					this.setState({ phase: 'between-neutral-down', holdProgress: 0 })
				} else if (phase === 'down') {
					this.down = avg
					this.phaseStart = sample.t
					this.setState({ phase: 'between-down-up', holdProgress: 0 })
				} else {
					const up = avg
					this.finish(up)
				}
			}
			return
		}

		if (
			phase === 'between-neutral-down' ||
			phase === 'between-down-up'
		) {
			const elapsed = sample.t - this.phaseStart
			const progress = Math.min(1, elapsed / REST_MS)
			this.setState({ phase, holdProgress: progress })
			if (elapsed >= REST_MS) {
				this.phaseStart = sample.t
				this.resetAccum()
				if (phase === 'between-neutral-down') {
					this.setState({ phase: 'down', holdProgress: 0 })
				} else {
					this.setState({ phase: 'up', holdProgress: 0 })
				}
			}
		}
	}

	private finish(up: Vec3): void {
		if (!this.neutral || !this.down) {
			this.setState({ phase: 'failed', holdProgress: 0, error: 'Missing samples' })
			return
		}
		const dDown: Vec3 = {
			x: this.down.x - this.neutral.x,
			y: this.down.y - this.neutral.y,
			z: this.down.z - this.neutral.z,
		}
		const dUp: Vec3 = {
			x: up.x - this.neutral.x,
			y: up.y - this.neutral.y,
			z: up.z - this.neutral.z,
		}
		const cfg = resolveDirection(dDown, dUp)
		if (!cfg) {
			this.setState({
				phase: 'failed',
				holdProgress: 0,
				error: 'Could not distinguish up from down. Try again with larger head tilts.',
			})
			return
		}
		this.setState({ phase: 'done', holdProgress: 1, result: cfg })
	}

	private averageAndReset(): Vec3 {
		const n = Math.max(1, this.count)
		const avg: Vec3 = {
			x: this.sum.x / n,
			y: this.sum.y / n,
			z: this.sum.z / n,
		}
		this.resetAccum()
		return avg
	}

	private resetAccum(): void {
		this.sum = { x: 0, y: 0, z: 0 }
		this.count = 0
	}

	private setState(next: CalibrationState): void {
		this.state = next
		this.cb.onStateChange?.(next)
	}
}

/**
 * Pick the axis that responds most to pitch, and determine its sign for "down".
 * The chosen axis is the one where (deltaDown, deltaUp) have opposite signs
 * AND the largest combined magnitude. If no axis has opposite signs (user
 * didn't tilt enough, or hardware is weird), returns null.
 */
function resolveDirection(
	deltaDown: Vec3,
	deltaUp: Vec3,
): DirectionConfig | null {
	const axes: Axis[] = ['x', 'y', 'z']
	let best: { axis: Axis; score: number; signDown: 1 | -1 } | null = null
	for (const axis of axes) {
		const d = deltaDown[axis]
		const u = deltaUp[axis]
		if (d === 0 || u === 0) continue
		if (Math.sign(d) === Math.sign(u)) continue
		const score = Math.abs(d) + Math.abs(u)
		if (!best || score > best.score) {
			best = { axis, score, signDown: d > 0 ? 1 : -1 }
		}
	}
	if (!best) return null
	return { axis: best.axis, signDown: best.signDown }
}
