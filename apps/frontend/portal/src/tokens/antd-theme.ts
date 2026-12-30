import { theme, type ThemeConfig } from 'antd';

const sharedTokens: ThemeConfig['token'] = {
  fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Segoe UI', Roboto, sans-serif",
  borderRadius: 10,
  borderRadiusLG: 14,
  borderRadiusSM: 6,
  controlHeight: 38
};

export const ventoLightTheme: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    ...sharedTokens,
    colorPrimary: '#2E64C7',
    colorInfo: '#4598E6',
    colorBgLayout: '#FAF9F7',
    colorBgContainer: '#FFFFFF',
    colorBgElevated: '#FFFFFF',
    colorText: '#111318',
    colorTextSecondary: '#525866',
    colorBorder: 'rgba(17, 19, 24, 0.10)',
    colorBorderSecondary: 'rgba(17, 19, 24, 0.06)'
  }
};

export const ventoDarkTheme: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    ...sharedTokens,
    colorPrimary: '#4C96F0',
    colorInfo: '#67AAFF',
    colorBgLayout: '#111318',
    colorBgContainer: '#171A21',
    colorBgElevated: '#1E222C',
    colorText: '#F5F7FA',
    colorTextSecondary: '#A1A8B8',
    colorBorder: 'rgba(255, 255, 255, 0.10)',
    colorBorderSecondary: 'rgba(255, 255, 255, 0.06)'
  }
};
