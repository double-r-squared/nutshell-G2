import { useRef, useState, type ReactNode } from 'react'
import {
	IcEditCross,
	IcEditUploadToCloud,
} from 'even-toolkit/web/icons/svg-icons'

// Custom drop-zone that fills with the picked file's details rather
// than spilling a chip below the dropper. Toolkit's FileUpload always
// renders the dashed-border zone + a separate file chip; we want one
// surface that reads as "empty drop zone" or "this file is picked,"
// not both. The X in the top-right clears the file.

interface Props {
	file: File | null
	onFiles: (files: File[]) => void
	accept?: string
	label?: string
	disabled?: boolean
	overlay?: ReactNode
}

export function FileDropZone({
	file,
	onFiles,
	accept,
	label = 'Drop a file or tap to browse',
	disabled = false,
	overlay,
}: Props) {
	const [dragging, setDragging] = useState(false)
	const inputRef = useRef<HTMLInputElement>(null)

	const handle = (list: FileList | null) => {
		if (!list || list.length === 0) return
		onFiles([list[0]])
	}

	const onClick = () => {
		if (disabled || file) return
		inputRef.current?.click()
	}

	const onClear = (e: React.MouseEvent) => {
		e.stopPropagation()
		onFiles([])
		if (inputRef.current) inputRef.current.value = ''
	}

	const filled = !!file

	return (
		<div
			role="button"
			tabIndex={disabled ? -1 : 0}
			onDragOver={(e) => {
				if (disabled) return
				e.preventDefault()
				setDragging(true)
			}}
			onDragLeave={() => setDragging(false)}
			onDrop={(e) => {
				if (disabled) return
				e.preventDefault()
				setDragging(false)
				handle(e.dataTransfer.files)
			}}
			onClick={onClick}
			className={`relative border-2 border-dashed rounded-[6px] p-6 text-center transition-colors ${
				dragging ? 'border-accent bg-accent-alpha' : 'border-border'
			} ${disabled ? 'opacity-50 pointer-events-none' : !filled ? 'cursor-pointer hover:border-accent' : ''}`}
		>
			{!filled ? (
				<>
					<IcEditUploadToCloud className="w-8 h-8 mx-auto mb-2 text-text-dim" />
					<p className="text-[15px] tracking-[-0.15px] text-text-dim">{label}</p>
				</>
			) : (
				<div className="flex flex-col items-center gap-1">
					<div className="text-[15px] tracking-[-0.15px] text-text break-all">
						{file?.name}
					</div>
					<div className="text-[12px] tracking-[-0.12px] text-text-dim font-mono">
						{formatSize(file?.size ?? 0)}
					</div>
				</div>
			)}

			{filled && !disabled && (
				<button
					type="button"
					onClick={onClear}
					aria-label="Clear file"
					className="absolute top-2 right-2 size-7 inline-flex items-center justify-center rounded-[6px] text-text-dim hover:text-negative hover:bg-negative-alpha transition-colors"
				>
					<IcEditCross width={14} height={14} />
				</button>
			)}

			{overlay}

			<input
				ref={inputRef}
				type="file"
				accept={accept}
				onChange={(e) => handle(e.target.files)}
				className="hidden"
			/>
		</div>
	)
}

function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
