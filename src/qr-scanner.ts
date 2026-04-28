import jsQR from 'jsqr'

// QR scanner overlay. Opens a modal with a live camera feed, polls for
// a QR every animation frame, and resolves with the decoded text on
// success. Cancel resolves with null. Errors (camera unavailable,
// permission denied) reject so the caller can surface a real message.
//
// Decoded text is opaque to this module — the caller validates and
// extracts whatever fields it cares about (e.g. host:port?key=...).

export type ScanResult = string | null

// Translate the standard MediaError name into a user-facing string with a
// pointer at the most likely fix. Keeps the original `name` + message in
// the connection log so we can pin down which failure mode it actually is.
function explainMediaError(err: unknown): string {
	const e = err as { name?: string; message?: string }
	const name = e?.name || ''
	const detail = e?.message || String(err)
	console.warn(`[qr] getUserMedia failed: ${name || 'unknown'} — ${detail}`)
	switch (name) {
		case 'NotAllowedError':
		case 'PermissionDeniedError':
			return 'Camera permission denied. Reinstall the latest .ehpk, then grant camera access to Even Hub in your phone settings.'
		case 'NotFoundError':
		case 'DevicesNotFoundError':
			return 'No camera device was found on this phone.'
		case 'NotReadableError':
		case 'TrackStartError':
			return 'Camera is busy — close other apps using it and try again.'
		case 'OverconstrainedError':
		case 'ConstraintNotSatisfiedError':
			return "This phone's camera doesn't support the requested mode."
		case 'SecurityError':
			return 'The webview is not running in a secure context, which getUserMedia requires.'
		case 'AbortError':
			return 'Camera startup was aborted before it could open.'
		default:
			return name ? `Camera unavailable (${name}).` : `Camera unavailable: ${detail}`
	}
}

export async function scanQrFromCamera(): Promise<ScanResult> {
	// Log the webview's security posture before we call getUserMedia. If
	// `isSecureContext` is false the OS-level grant won't help — the call
	// will reject with NotAllowedError regardless. Surfacing this lets us
	// distinguish "Even Hub serves us from http:// (insecure context)"
	// from "Even Hub doesn't proxy the camera permission to the WebView".
	console.info(
		`[qr] secure-context check — isSecureContext=${window.isSecureContext} ` +
			`protocol=${location.protocol} host=${location.host}`,
	)
	if (!navigator.mediaDevices?.getUserMedia) {
		throw new Error(
			"This device's camera isn't accessible from the app. Type the address and key by hand instead.",
		)
	}

	const overlay = document.createElement('div')
	overlay.className = 'qr-overlay'
	overlay.innerHTML = `
		<div class="qr-frame">
			<video id="qr-video" playsinline muted autoplay></video>
			<canvas id="qr-canvas" hidden></canvas>
			<div class="qr-hint">Point at the QR code in the server terminal</div>
			<button class="qr-cancel" type="button">Cancel</button>
		</div>
	`
	document.body.appendChild(overlay)
	const video = overlay.querySelector<HTMLVideoElement>('#qr-video')!
	const canvas = overlay.querySelector<HTMLCanvasElement>('#qr-canvas')!
	const cancelBtn = overlay.querySelector<HTMLButtonElement>('.qr-cancel')!

	let stream: MediaStream | null = null
	let rafId: number | null = null
	let settled = false

	const cleanup = () => {
		if (rafId != null) cancelAnimationFrame(rafId)
		if (stream) for (const track of stream.getTracks()) track.stop()
		overlay.remove()
	}

	return new Promise<ScanResult>((resolve, reject) => {
		const settle = (result: ScanResult, err?: Error) => {
			if (settled) return
			settled = true
			cleanup()
			if (err) reject(err)
			else resolve(result)
		}

		cancelBtn.addEventListener('click', () => settle(null))
		overlay.addEventListener('click', (e) => {
			if (e.target === overlay) settle(null)
		})

		navigator.mediaDevices
			.getUserMedia({
				video: { facingMode: 'environment' },
				audio: false,
			})
			.then((s) => {
				stream = s
				video.srcObject = s
				return video.play()
			})
			.then(() => {
				const ctx = canvas.getContext('2d', { willReadFrequently: true })
				if (!ctx) throw new Error('Canvas 2D context unavailable')
				const tick = () => {
					if (settled) return
					if (video.readyState === video.HAVE_ENOUGH_DATA) {
						canvas.width = video.videoWidth
						canvas.height = video.videoHeight
						ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
						const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
						const code = jsQR(img.data, img.width, img.height, {
							inversionAttempts: 'dontInvert',
						})
						if (code?.data) {
							settle(code.data)
							return
						}
					}
					rafId = requestAnimationFrame(tick)
				}
				rafId = requestAnimationFrame(tick)
			})
			.catch((err: unknown) => {
				settle(null, new Error(explainMediaError(err)))
			})
	})
}

// Parse a Nutshell connect URL. Accepts formats:
//   http://host:port?key=<api-key>
//   https://host:port?key=<api-key>
//   host:port?key=<api-key>            (bare, server's URL minus the scheme)
//   nutshell://host:port?key=<api-key> (custom scheme, future-proofing)
//
// Returns { host, key } where host is the bare "host:port" string the
// existing connect form expects, or null when the input doesn't match.
export function parseConnectPayload(text: string): { host: string; key: string } | null {
	if (!text) return null
	const trimmed = text.trim()
	// Strip an optional scheme so URL parsing works on bare host:port forms too.
	const withScheme = /^[a-z][a-z0-9+\-.]*:\/\//i.test(trimmed)
		? trimmed
		: `http://${trimmed}`
	let url: URL
	try {
		url = new URL(withScheme)
	} catch {
		return null
	}
	const key = url.searchParams.get('key')
	if (!key) return null
	const host = url.port ? `${url.hostname}:${url.port}` : url.hostname
	return { host, key }
}
