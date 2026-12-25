// Chart colour palettes (the only other place besides tokens.css where colours live).

export const PALETTES = {
  aurora: ['#2DD4BF', '#6366F1', '#38BDF8', '#FBBF24', '#FB7185', '#A78BFA', '#A3E635', '#94A3B8'],
  tide: ['#14B8A6', '#0EA5E9', '#3B82F6', '#22D3EE', '#0EA5A4', '#0891B2', '#1D4ED8', '#64748B'],
  ember: ['#F97316', '#F59E0B', '#EF4444', '#FB7185', '#FBBF24', '#EA580C', '#DC2626', '#78716C'],
  mono: ['#E2E8F0', '#94A3B8', '#64748B', '#CBD5E1', '#475569', '#A3B3C9', '#334155', '#6F8199'],
  forest: ['#34D399', '#22C55E', '#84CC16', '#10B981', '#A3E635', '#14B8A6', '#4ADE80', '#86EFAC'],
  candy: ['#F472B6', '#C084FC', '#818CF8', '#38BDF8', '#FB7185', '#F0ABFC', '#A5B4FC', '#FDA4AF'],
  okabe_ito: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#F0E442', '#666666'],
  npg: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#B09C85'],
  aaas: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280', '#BB0021', '#5F559B', '#A20056'],
  lancet: ['#00468B', '#ED0000', '#42B6ED', '#0099B4', '#925E9F', '#FDAF91', '#AD002A', '#ADB6B6'],
  nejm: ['#BC3C29', '#0072B5', '#E18727', '#20854E', '#7876B1', '#6F99AD', '#FFDC91', '#EE4C97'],
  viridis: ['#440154', '#414487', '#2A788E', '#22A884', '#7AD151', '#FDE725', '#31688E', '#35B779'],
};

export const PALETTES_PAPER = {
  aurora: ['#0D9488', '#4F46E5', '#0284C7', '#D97706', '#E11D48', '#7C3AED', '#65A30D', '#64748B'],
  tide: ['#0F766E', '#0369A1', '#1D4ED8', '#0891B2', '#0D9488', '#0E7490', '#1E40AF', '#475569'],
  ember: ['#EA580C', '#D97706', '#DC2626', '#E11D48', '#B45309', '#C2410C', '#B91C1C', '#57534E'],
  mono: ['#0F172A', '#475569', '#64748B', '#334155', '#94A3B8', '#1E293B', '#CBD5E1', '#6F8199'],
  forest: ['#047857', '#15803D', '#4D7C0F', '#059669', '#65A30D', '#0F766E', '#16A34A', '#166534'],
  candy: ['#DB2777', '#9333EA', '#4F46E5', '#0284C7', '#E11D48', '#A21CAF', '#4338CA', '#BE185D'],
  okabe_ito: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#B8A400', '#333333'],
  npg: ['#D43F2C', '#2C9DB8', '#00866F', '#2C4373', '#DE8764', '#6D7B9E', '#6FBCAC', '#96766B'],
  aaas: ['#2C3A80', '#D90000', '#007338', '#52116A', '#006C6A', '#A5001B', '#4A417F', '#8C0042'],
  lancet: ['#003A75', '#D90000', '#2E9BD1', '#007F99', '#7A4A8A', '#F59B74', '#940023', '#8F9E9E'],
  nejm: ['#A32E20', '#00629E', '#CB7319', '#187244', '#625D9C', '#5A8496', '#EBCB78', '#DB3E86'],
  viridis: ['#440154', '#414487', '#2A788E', '#22A884', '#5FB83F', '#C8D52B', '#31688E', '#35B779'],
};

export function palette(name, theme = 'ink') {
  const book = theme === 'paper' ? PALETTES_PAPER : PALETTES;
  return book[name] || book.aurora;
}

export function paletteNames() { return Object.keys(PALETTES); }
