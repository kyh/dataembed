import { createElement } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";
import {
  AlignLeftIcon,
  ArrowUpRightIcon,
  BoxIcon,
  BracesIcon,
  BriefcaseIcon,
  Building2Icon,
  BuildingIcon,
  CalendarClockIcon,
  CalendarIcon,
  CarIcon,
  ChartLineIcon,
  CircleChevronDownIcon,
  CircleDollarSignIcon,
  ClipboardListIcon,
  CreditCardIcon,
  DatabaseIcon,
  EyeIcon,
  FileTextIcon,
  FlagIcon,
  FolderIcon,
  GlobeIcon,
  GraduationCapIcon,
  HandshakeIcon,
  HashIcon,
  HeartIcon,
  HouseIcon,
  InboxIcon,
  LandmarkIcon,
  LayersIcon,
  LightbulbIcon,
  LinkIcon,
  ListChecksIcon,
  ListRestartIcon,
  MailIcon,
  MapPinIcon,
  MegaphoneIcon,
  MessageSquareTextIcon,
  PackageIcon,
  PhoneIcon,
  PlugIcon,
  RocketIcon,
  SearchIcon,
  ShoppingCartIcon,
  SparklesIcon,
  SquareCheckIcon,
  StarIcon,
  StoreIcon,
  TableIcon,
  TagIcon,
  TargetIcon,
  TicketIcon,
  TruckIcon,
  TypeIcon,
  UserIcon,
  UsersIcon,
  WandSparklesIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react";

/** Icons an object can pick, by the kebab-case lucide name stored on the object. */
const OBJECT_ICONS = {
  box: BoxIcon,
  briefcase: BriefcaseIcon,
  building: BuildingIcon,
  "building-2": Building2Icon,
  calendar: CalendarIcon,
  car: CarIcon,
  "chart-line": ChartLineIcon,
  "circle-dollar-sign": CircleDollarSignIcon,
  "clipboard-list": ClipboardListIcon,
  "credit-card": CreditCardIcon,
  database: DatabaseIcon,
  eye: EyeIcon,
  "file-text": FileTextIcon,
  flag: FlagIcon,
  folder: FolderIcon,
  globe: GlobeIcon,
  "graduation-cap": GraduationCapIcon,
  handshake: HandshakeIcon,
  heart: HeartIcon,
  inbox: InboxIcon,
  landmark: LandmarkIcon,
  layers: LayersIcon,
  lightbulb: LightbulbIcon,
  mail: MailIcon,
  "map-pin": MapPinIcon,
  megaphone: MegaphoneIcon,
  package: PackageIcon,
  rocket: RocketIcon,
  "shopping-cart": ShoppingCartIcon,
  star: StarIcon,
  store: StoreIcon,
  table: TableIcon,
  tag: TagIcon,
  target: TargetIcon,
  ticket: TicketIcon,
  truck: TruckIcon,
  user: UserIcon,
  users: UsersIcon,
  wrench: WrenchIcon,
  zap: ZapIcon,
} satisfies Record<string, LucideIcon>;

/** Everything else the app names by string: field types, plugins and their actions. */
const OTHER_ICONS = {
  "align-left": AlignLeftIcon,
  "arrow-up-right": ArrowUpRightIcon,
  braces: BracesIcon,
  "calendar-clock": CalendarClockIcon,
  "circle-chevron-down": CircleChevronDownIcon,
  hash: HashIcon,
  house: HouseIcon,
  link: LinkIcon,
  "list-checks": ListChecksIcon,
  "list-restart": ListRestartIcon,
  "message-square-text": MessageSquareTextIcon,
  phone: PhoneIcon,
  plug: PlugIcon,
  search: SearchIcon,
  sparkles: SparklesIcon,
  "square-check": SquareCheckIcon,
  type: TypeIcon,
  "wand-sparkles": WandSparklesIcon,
} satisfies Record<string, LucideIcon>;

const ICONS = new Map<string, LucideIcon>([
  ...Object.entries(OBJECT_ICONS),
  ...Object.entries(OTHER_ICONS),
]);

/** Names offered by the object icon picker, in display order. */
export const OBJECT_ICON_NAMES: readonly string[] = Object.keys(OBJECT_ICONS);

/**
 * The lucide component for a stored icon name. Names come from the database, plugins and agents,
 * so anything unknown falls back to `fallback` rather than importing lucide dynamically.
 */
export const getAppIcon = (name: string | null | undefined, fallback: LucideIcon = BoxIcon) =>
  (name ? ICONS.get(name) : undefined) ?? fallback;

type AppIconProps = LucideProps & { name: string | null | undefined };

/** Renders a stored icon name; unknown names render a box. */
export const AppIcon = ({ name, ...props }: AppIconProps) =>
  createElement(getAppIcon(name), { "aria-hidden": true, ...props });
