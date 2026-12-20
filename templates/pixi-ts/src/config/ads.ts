/**
 * 编译期广告开关：由构建脚本根据 game.meta.json 的 adsEnabled 注入 VITE_ADS_ENABLED。
 * 值为 'false' 时，所有受此开关保护的看广告按钮与调用会在生产构建中被 Tree-shake 剔除。
 */
export const ADS_ENABLED: boolean = import.meta.env.VITE_ADS_ENABLED !== 'false';
