import { useMemo, useState } from 'react'
import { Dialog } from 'even-toolkit/web'
import { useAppCtx } from '../state/AppContext'
import { useAppBump } from '../state/store'
import { getActiveServer, getSessionState } from '../client/doc-session'

// Wide button at the bottom of the Settings stack. Tapping opens a dialog
// that explains how to file a bug report, exposes the current build
// identity (phone version, server version + SHA) for one-tap copy, and
// pops a pre-filled email composer via mailto:.
//
// Lives next to the version-on-server-card affordance — together they
// make it trivial to attach the relevant build info to a report without
// asking the user to find a settings menu and read a number off it.

const BUG_EMAIL = 'natealmanza3@gmail.com'

export function BugReportCard() {
	const [open, setOpen] = useState(false)
	const { store } = useAppCtx()
	useAppBump(store)

	// Read the current build identity so the dialog can pre-fill it. Done
	// here rather than inside <BugReportDialog> so the dialog stays a pure
	// renderer; the parent owns the data lookup.
	const phoneVersion = __APP_VERSION__
	const server = getActiveServer()
	const session = server ? getSessionState(server.serverId) : undefined
	const serverTag = session?.version
		? `v${session.version}${session.gitSha ? ` · ${session.gitSha}` : ''}`
		: '(not connected)'

	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-[6px] border border-border text-text-dim hover:text-text hover:bg-surface-light transition-colors text-[14px] tracking-[-0.14px]"
				aria-label="Report a bug"
			>
				<BugIcon />
				<span>Report a bug</span>
			</button>
			{open && (
				<BugReportDialog
					phoneVersion={phoneVersion}
					serverTag={serverTag}
					onClose={() => setOpen(false)}
				/>
			)}
		</>
	)
}

function BugReportDialog({
	phoneVersion,
	serverTag,
	onClose,
}: {
	phoneVersion: string
	serverTag: string
	onClose: () => void
}) {
	const [copied, setCopied] = useState(false)

	const stub = useMemo(
		() =>
			[
				`Phone: v${phoneVersion}`,
				`Server: ${serverTag}`,
				'',
				'What I was doing:',
				'',
				'What I expected:',
				'',
				'What happened instead:',
				'',
				'Errors / magnifier popup contents (if any):',
				'',
			].join('\n'),
		[phoneVersion, serverTag],
	)

	const onCopy = async () => {
		try {
			await navigator.clipboard?.writeText(stub)
			setCopied(true)
			setTimeout(() => setCopied(false), 1500)
		} catch {
			// no-op
		}
	}

	const onMail = () => {
		const subject = encodeURIComponent('Nutshell bug report')
		const body = encodeURIComponent(stub)
		window.location.href = `mailto:${BUG_EMAIL}?subject=${subject}&body=${body}`
	}

	return (
		<Dialog
			open
			onClose={onClose}
			title="Report a bug"
			actions={[
				{ label: copied ? 'Copied' : 'Copy', onClick: () => void onCopy() },
				{ label: 'Open email', onClick: onMail },
			]}
		>
			<div className="text-[15px] tracking-[-0.15px] text-text leading-relaxed flex flex-col gap-3 mt-2">
				<p>
					Send a short message to{' '}
					<a
						href={`mailto:${BUG_EMAIL}`}
						className="underline text-text"
					>
						{BUG_EMAIL}
					</a>
					.
				</p>
				<p>Include:</p>
				<ul className="list-disc pl-5 flex flex-col gap-1 text-[14px]">
					<li>Phone version + server version (below)</li>
					<li>What you were doing when it broke</li>
					<li>Any error messages or magnifier popup contents</li>
				</ul>
				<div className="mt-1 rounded-[6px] bg-surface-light px-3 py-2 font-mono text-[13px] text-text whitespace-pre-wrap">
					{`Phone: v${phoneVersion}\nServer: ${serverTag}`}
				</div>
				<p className="text-[13px] text-text-dim">
					"Copy" puts a pre-filled report on your clipboard. "Open email"
					launches your mail app with the same stub already in the body.
				</p>
			</div>
		</Dialog>
	)
}

function BugIcon() {
	// Simple line-art bug. No suitable glyph in even-toolkit's icon set, so
	// we draw inline. Stroke uses currentColor for theme parity.
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.6"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M9 4l1 2M15 4l-1 2" />
			<rect x="7" y="7" width="10" height="12" rx="5" />
			<path d="M7 11H4M7 14H3M7 17l-3 2M17 11h3M17 14h4M17 17l3 2M12 7v12" />
		</svg>
	)
}
