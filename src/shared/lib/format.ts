const WESTERN_LOCALE = 'ar-EG-u-nu-latn';

const moneyFormatter2dp = new Intl.NumberFormat(WESTERN_LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const moneyFormatter0dp = new Intl.NumberFormat(WESTERN_LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const quantityFormatter = new Intl.NumberFormat(WESTERN_LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export type NumericInput = number | string | null | undefined;

/**
 * Converts a numeric input into integer piastres (cents) to avoid floating-point drift.
 */
export function toPiastres(value: NumericInput): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'string' ? Number(value.replace(/,/g, '').trim()) : value;
  if (!Number.isFinite(parsed)) return 0;
  const rounded = Math.round(parsed * 100);
  return rounded === 0 ? 0 : rounded;
}

/**
 * Converts integer piastres back into a decimal amount with at most 2 decimal places.
 */
export function fromPiastres(piastres: number): number {
  return Math.round(piastres) / 100;
}

/**
 * Parses a raw money input string or number into a rounded 2-decimal value.
 */
export function parseMoneyInput(value: NumericInput): number {
  return fromPiastres(toPiastres(value));
}

export interface FormatMoneyOptions {
  /** Whether to append the currency label (default: true). */
  withCurrency?: boolean;
  /** Currency label to append (default: 'ج.م'). */
  currencyLabel?: string;
  /** Number of fraction digits: 2 (default) or 0 for compact integer summaries. */
  decimals?: 0 | 2;
}

/**
 * Formats a monetary value using Intl.NumberFormat with Western digits and integer-piastre precision.
 */
export function formatMoney(amount: NumericInput, options: FormatMoneyOptions = {}): string {
  const {
    withCurrency = true,
    currencyLabel = 'ج.م',
    decimals = 2,
  } = options;

  const piastres = toPiastres(amount);
  const exactAmount = fromPiastres(piastres);
  const formatter = decimals === 0 ? moneyFormatter0dp : moneyFormatter2dp;
  const formattedNumber = formatter.format(exactAmount);

  return withCurrency ? `${formattedNumber} ${currencyLabel}` : formattedNumber;
}

export type CashFlowDirection = 'inflow' | 'outflow' | 'neutral';

export interface CashFlowFormatted {
  piastres: number;
  direction: CashFlowDirection;
  sign: '+' | '−' | '';
  absFormatted: string;
  formatted: string;
}

export interface FormatCashFlowOptions extends FormatMoneyOptions {
  /** Explicit direction override when the stored amount is unsigned (e.g. an outcome/expense column). */
  direction?: 'inflow' | 'outflow';
  /** Show '+' for positive inflows (default: true). */
  showPlusSign?: boolean;
}

/**
 * Formats a cash-flow amount with explicit direction, sign, and integer-piastre precision.
 */
export function formatCashFlow(
  amount: NumericInput,
  options: FormatCashFlowOptions = {}
): CashFlowFormatted {
  const {
    withCurrency = true,
    currencyLabel = 'ج.م',
    decimals = 2,
    direction: forcedDirection,
    showPlusSign = true,
  } = options;

  const rawPiastres = toPiastres(amount);
  const effectivePiastres =
    forcedDirection === 'outflow'
      ? -Math.abs(rawPiastres)
      : forcedDirection === 'inflow'
        ? Math.abs(rawPiastres)
        : rawPiastres;

  const direction: CashFlowDirection =
    effectivePiastres > 0 ? 'inflow' : effectivePiastres < 0 ? 'outflow' : 'neutral';

  const sign: '+' | '−' | '' =
    direction === 'inflow' ? (showPlusSign ? '+' : '') : direction === 'outflow' ? '−' : '';

  const absFormatted = formatMoney(fromPiastres(Math.abs(effectivePiastres)), {
    withCurrency,
    currencyLabel,
    decimals,
  });

  const formatted = sign ? `${sign}${absFormatted}` : absFormatted;

  return {
    piastres: effectivePiastres,
    direction,
    sign,
    absFormatted,
    formatted,
  };
}

/**
 * Formats general quantities, counts, or metrics using Western digits without floating-point noise.
 */
export function formatNumber(num: NumericInput): string {
  if (num === null || num === undefined || num === '') return '0';
  const n = typeof num === 'string' ? Number(num.replace(/,/g, '').trim()) : num;
  if (!Number.isFinite(n)) return '0';
  return quantityFormatter.format(Math.round(n * 100) / 100);
}

/** Formats a quantity together with its unit label (e.g. `3 باكتة`). */
export function formatQtyWithUnit(qty: NumericInput, unit?: string | null): string {
  const label = String(unit || '').trim();
  return `${formatNumber(qty)}${label ? ` ${label}` : ''}`;
}

export interface PackagedStockOptions {
  hasPackage?: boolean | null;
  packageUnit?: string | null;
  unitsPerPackage?: NumericInput;
  baseUnit?: string | null;
}

export interface PackagedStockParts {
  packages: number;
  loose: number;
  unitsPerPackage: number;
  totalUnits: number;
  isPackaged: boolean;
}

/**
 * Splits a base-unit quantity into full packages + loose base units.
 * Returns `isPackaged: false` when the product has no valid package conversion.
 */
export function splitPackagedStock(
  totalUnits: NumericInput,
  options: PackagedStockOptions = {}
): PackagedStockParts {
  const rawTotal = typeof totalUnits === 'string' ? Number(totalUnits.replace(/,/g, '').trim()) : totalUnits;
  const total = Number.isFinite(rawTotal) ? Math.round(Number(rawTotal) * 10000) / 10000 : 0;
  const per = typeof options.unitsPerPackage === 'string'
    ? Number(options.unitsPerPackage.replace(/,/g, '').trim())
    : Number(options.unitsPerPackage);
  const isPackaged = Boolean(options.hasPackage) && Number.isFinite(per) && per > 1;

  // Negative balances cannot be split into packages; show the base-unit total.
  if (!isPackaged || total < 0) {
    return { packages: 0, loose: total, unitsPerPackage: 1, totalUnits: total, isPackaged: false };
  }

  const packages = Math.floor(total / per);
  const loose = Math.round((total - packages * per) * 10000) / 10000;
  return { packages, loose, unitsPerPackage: per, totalUnits: total, isPackaged: true };
}

/**
 * Formats base-unit stock as full packages + loose units, e.g.
 * `8 باكتة + 7 كيس (103 كيس)`; falls back to `103 كيس` when not packaged.
 */
export function formatPackagedStock(
  totalUnits: NumericInput,
  options: PackagedStockOptions = {}
): string {
  const baseLabel = String(options.baseUnit || '').trim();
  const parts = splitPackagedStock(totalUnits, options);
  const withBase = (value: number) => `${formatNumber(value)}${baseLabel ? ` ${baseLabel}` : ''}`;

  if (!parts.isPackaged) return withBase(parts.totalUnits);

  const packageLabel = String(options.packageUnit || '').trim() || 'كرتونة';
  const chunks: string[] = [];
  if (parts.packages > 0) chunks.push(`${formatNumber(parts.packages)} ${packageLabel}`);
  if (parts.loose > 0 || parts.packages === 0) chunks.push(withBase(parts.loose));

  const summary = chunks.join(' + ');
  return parts.packages > 0 ? `${summary} (${withBase(parts.totalUnits)})` : summary;
}

export const monthNames = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

export function getTodayISO(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function cn(...classes: (string | undefined | null | false)[]): string {
  return classes.filter(Boolean).join(' ');
}
