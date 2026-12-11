import type { GlobalThemeOverrides } from 'naive-ui';

/**
 * 主题覆盖保持"少而准"：只改主色、圆角、字体与卡片的留白。
 * 面板的观感主要来自结构（顶部两行导航、密集表格、等宽数字），
 * 而不是把每个组件都刷一遍 —— 刷得越多越像模板。
 */
const FONT_FAMILY =
  '"Inter", "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, "Segoe UI", sans-serif';

const FONT_MONO =
  '"JetBrains Mono", ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';

const shared: GlobalThemeOverrides = {
  common: {
    fontFamily: FONT_FAMILY,
    fontFamilyMono: FONT_MONO,
    fontSize: '13px',
    fontSizeMini: '11px',
    fontSizeTiny: '12px',
    fontSizeSmall: '13px',
    fontSizeMedium: '14px',
    fontSizeLarge: '15px',
    heightSmall: '30px',
    heightMedium: '34px',
    borderRadius: '8px',
    borderRadiusSmall: '6px',
    fontWeightStrong: '600',
    successColor: '#2f9e71',
    warningColor: '#d9922e',
    errorColor: '#d9534f',
    infoColor: '#4c8dff',
  },
  Button: {
    borderRadiusSmall: '6px',
    borderRadiusMedium: '7px',
  },
  Card: {
    borderRadius: '10px',
    paddingMedium: '16px 18px',
    paddingSmall: '14px 16px',
    titleFontSizeMedium: '14px',
    titleFontSizeSmall: '13.5px',
    titleFontWeight: '600',
  },
  DataTable: {
    fontSizeSmall: '13px',
    thFontWeight: '500',
  },
  Menu: {
    itemHeight: '34px',
  },
  Input: {
    borderRadius: '7px',
  },
  Dropdown: {
    borderRadius: '10px',
    optionHeightMedium: '30px',
    fontSizeMedium: '12.5px',
    padding: '4px',
  },
};

const light: GlobalThemeOverrides = {
  common: {
    ...shared.common,
    primaryColor: '#2f6fed',
    primaryColorHover: '#4b84f5',
    primaryColorPressed: '#255bd0',
    primaryColorSuppl: '#4b84f5',
    bodyColor: '#f7f7f8',
    cardColor: '#ffffff',
    modalColor: '#ffffff',
    popoverColor: '#ffffff',
    tableColor: '#ffffff',
    tableHeaderColor: '#f1f2f4',
    tableColorHover: '#f4f6f8',
    actionColor: '#f4f5f7',
    borderColor: '#e4e5e9',
    dividerColor: '#ececef',
    textColorBase: '#18181b',
    textColor1: '#18181b',
    textColor2: '#52525b',
    textColor3: '#8b8b93',
    boxShadow1: '0 1px 2px rgba(16, 24, 40, 0.05)',
    boxShadow2: '0 12px 32px rgba(16, 24, 40, 0.12)',
  },
  Card: {
    ...shared.Card,
    borderColor: '#e7e7ea',
    titleTextColor: '#18181b',
  },
  DataTable: {
    ...shared.DataTable,
    borderColor: '#ececef',
    thColor: '#f1f2f4',
    thTextColor: '#6f6f78',
    tdColor: '#ffffff',
    tdColorHover: '#f6f7f9',
    tdTextColor: '#18181b',
  },
  Dropdown: {
    ...shared.Dropdown,
    color: '#ffffff',
    optionTextColor: '#3f3f46',
    optionColorHover: 'rgba(0, 0, 0, 0.04)',
    dividerColor: '#ececef',
  },
};

const dark: GlobalThemeOverrides = {
  common: {
    ...shared.common,
    primaryColor: '#4c8dff',
    primaryColorHover: '#6ba1ff',
    primaryColorPressed: '#3b79e6',
    primaryColorSuppl: '#4c8dff',
    bodyColor: '#101014',
    cardColor: '#16181d',
    modalColor: '#1a1c22',
    popoverColor: '#1a1c22',
    tableColor: '#16181d',
    tableHeaderColor: '#1a1c22',
    tableColorHover: '#1e2129',
    actionColor: '#1a1c22',
    borderColor: '#252932',
    dividerColor: '#1e222b',
    textColorBase: '#e6e8ee',
    textColor1: '#e6e8ee',
    textColor2: '#8b93a7',
    textColor3: '#5d6779',
    boxShadow1: '0 1px 2px rgba(0, 0, 0, 0.4)',
    boxShadow2: '0 16px 40px rgba(0, 0, 0, 0.55)',
    successColor: '#34d399',
    warningColor: '#fbbf24',
    errorColor: '#f87171',
    infoColor: '#4c8dff',
  },
  Card: {
    ...shared.Card,
    borderColor: '#252932',
    titleTextColor: '#e6e8ee',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.5)',
  },
  DataTable: {
    ...shared.DataTable,
    borderColor: '#1e222b',
    thColor: '#1a1c22',
    thTextColor: '#8b93a7',
    tdColor: '#16181d',
    tdColorHover: '#1e2129',
    tdTextColor: '#e6e8ee',
  },
  Dropdown: {
    ...shared.Dropdown,
    color: '#1a1c22',
    optionTextColor: '#c3c9d6',
    optionColorHover: 'rgba(255, 255, 255, 0.05)',
    dividerColor: '#252932',
  },
};

export function themeOverrides(isDark: boolean): GlobalThemeOverrides {
  return isDark ? dark : light;
}
