/** The icons of the buttons a host adds (protocol section 9): a name, or an image. */
import { BellIcon as Bell, CheckIcon as Check, CircleQuestionMarkIcon as CircleHelp, DownloadIcon as Download, EyeIcon as Eye, FlagIcon as Flag, InfoIcon as Info, LinkIcon as Link, LockIcon as Lock, MailIcon as Mail, MessageSquareIcon as MessageSquare, PlusIcon as Plus, PrinterIcon as Printer, SendIcon as Send, SettingsIcon as Settings, Share2Icon as Share2, SquareIcon as Square, StarIcon as Star, UploadIcon as Upload, XIcon as X, type IconComponent } from '@kition/tessera/icons/react'

/** The icon names a host may give its buttons; an unknown name shows a plain square. */
export const HOST_ICONS: Record<string, IconComponent> = {
  bell: Bell,
  check: Check,
  download: Download,
  eye: Eye,
  flag: Flag,
  help: CircleHelp,
  info: Info,
  link: Link,
  lock: Lock,
  mail: Mail,
  message: MessageSquare,
  plus: Plus,
  printer: Printer,
  send: Send,
  settings: Settings,
  share: Share2,
  star: Star,
  upload: Upload,
  x: X,
}

const images = new Map<string, IconComponent>()

/** The most `data:` icons kept drawn as images at once; the least recently used is dropped to make room for a new one. */
const MAX_IMAGE_ICONS = 32

/** A host icon as an icon component: a name from `HOST_ICONS`, or a `data:image/…` URL drawn as an image (it runs no script). `Object.hasOwn` keeps a name such as `constructor` or `__proto__` from resolving to an inherited property instead of a plain square. */
export function hostIcon(icon: string | undefined): IconComponent | undefined {
  if (!icon) return undefined
  if (!icon.startsWith('data:image/')) return Object.hasOwn(HOST_ICONS, icon) ? HOST_ICONS[icon] : Square
  const image = images.get(icon)
  if (image) {
    images.delete(icon)
    images.set(icon, image)
    return image
  }
  if (images.size >= MAX_IMAGE_ICONS) {
    const oldest = images.keys().next().value
    if (oldest !== undefined) images.delete(oldest)
  }
  const made = (({ size = 16 }: { size?: number }) => <img src={icon} width={size} height={size} alt="" aria-hidden="true" />) as unknown as IconComponent
  images.set(icon, made)
  return made
}
