import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react"
import * as Dropdown from "@radix-ui/react-dropdown-menu"
import { AudioLines, Check, type LucideIcon } from "lucide-react"
import { api, native, sampleIndex, samples } from "./api"
import { shortcut } from "./platform"
import type { ProjectInfo } from "./domain"

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon
  size?: number
  active?: boolean
  label?: string
}
export function Button({
  icon: Icon,
  size = 16,
  active,
  label,
  title,
  className = "",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={"tool " + (!children ? "icon " : "") + className}
      title={title ?? label}
      aria-label={label ?? title}
      aria-pressed={active}
      {...props}
    >
      {Icon && <Icon size={size} aria-hidden />}
      {children}
    </button>
  )
}

export type MenuOption = {
  label: string
  icon?: LucideIcon
  key?: string
  disabled?: boolean
  checked?: boolean
  danger?: boolean
  action: () => unknown
}
export function Menu({
  trigger,
  items,
  align = "start",
  restoreFocus = false,
}: {
  trigger: ReactElement
  items: (MenuOption | null | false)[]
  align?: "end" | "center" | "start"
  restoreFocus?: boolean
}) {
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          className="menu"
          align={align}
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={restoreFocus ? undefined : (e) => e.preventDefault()}
        >
          {items.map((item, i) =>
            !item ? (
              item === null && <Dropdown.Separator key={i} />
            ) : (
              <Dropdown.Item
                className={item.danger ? "danger" : undefined}
                key={item.label}
                disabled={item.disabled}
                onSelect={() => item.action()}
              >
                {item.icon ? (
                  <item.icon size={15} />
                ) : (
                  <span className="menu-slot">{item.checked && <Check size={15} />}</span>
                )}
                <span>{item.label}</span>
                <span className="flex-1" />
                {item.key && <kbd>{shortcut(item.key)}</kbd>}
              </Dropdown.Item>
            ),
          )}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  )
}

export function useSize<T extends HTMLElement>(ref: RefObject<T | null>) {
  const [size, update] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => update({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

const thumbs = new Map<string, Promise<string>>()
function getThumb(id: string, at: number) {
  const key = id + ":" + at
  if (!thumbs.has(key)) {
    if (thumbs.size > 400) thumbs.delete(thumbs.keys().next().value!)
    const job = api.thumbnail(id, at)
    thumbs.set(key, job)
    // A project switch cancels queued thumbnail requests. Retry on next view.
    void job.catch(() => {
      if (thumbs.get(key) === job) thumbs.delete(key)
    })
  }
  return thumbs.get(key)!
}

export function Shot({
  info,
  at,
  className = "",
  children,
  style,
}: {
  info: ProjectInfo
  at: number
  className?: string
  children?: ReactNode
  style?: CSSProperties
}) {
  const { sample, videoCodec, path } = info.media
  const [src, setSrc] = useState("")
  const time = Math.round(at / 250) * 250
  useEffect(() => {
    if (sample || !videoCodec || !native || !path) return
    let visible = true
    const wait = window.setTimeout(() => {
      getThumb(info.id, time)
        .then((url) => {
          if (visible) setSrc(url)
        })
        .catch(() => {
          if (visible) setSrc("")
        })
    }, 90)
    return () => {
      window.clearTimeout(wait)
      visible = false
    }
  }, [info.id, time, sample, videoCodec, path])
  const image = sample ? samples[sample].frames : src
  const imageStyle = image
    ? {
        backgroundImage: 'url("' + image + '")',
        backgroundSize: sample ? "500% 100%" : "cover",
        backgroundPosition: sample ? sampleIndex(sample, at) * 25 + "% center" : "center",
      }
    : {}
  return (
    <div className={"shot " + className} style={style} aria-hidden>
      {image && <div className="shot-crop" style={imageStyle} />}
      {!videoCodec && path && <AudioLines size={18} />}
      {children}
    </div>
  )
}

export function useResize(axis: "x" | "y", value: number, update: (n: number) => void) {
  const cleanup = useRef<() => void>(() => {})
  useEffect(() => () => cleanup.current(), [])
  return (e: React.PointerEvent) => {
    e.preventDefault()
    const start = axis === "x" ? e.clientX : e.clientY
    const onMove = (p: PointerEvent) => update(value + (axis === "x" ? p.clientX - start : start - p.clientY))
    const finish = () => {
      document.body.style.cursor = ""
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", finish)
    }
    cleanup.current = finish
    document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize"
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", finish)
    window.addEventListener("pointercancel", finish)
  }
}
