import type { LocationMapCard } from '../../types/domain';

export const UNKNOWN_COUNTRY_LABEL = '未标注国家';

/**
 * 联合国 M49 欧洲区域固定 44 主权国家白名单（ISO 3166-1 alpha-2）
 * - 明确包含：RU（俄罗斯整体）、GB（英国）、IS（冰岛）、NO（挪威）、CH（瑞士）、MC（摩纳哥）、VA、SM、AD、LI、MT
 * - 明确排除：TR（土耳其）、CY（塞浦路斯）、AM（亚美尼亚）、KZ（哈萨克斯坦）、UZ（乌兹别克斯坦）
 * - 禁止依赖经纬度临时判断国家是否属于欧洲
 */
export const EUROPE_M49_ISO_CODES: ReadonlySet<string> = new Set([
  'AL', 'AD', 'AT', 'BY', 'BE', 'BA', 'BG', 'HR', 'CZ', 'DK', 'EE', 'FI',
  'FR', 'DE', 'GR', 'HU', 'IS', 'IE', 'IT', 'LV', 'LI', 'LT', 'LU', 'MT',
  'MD', 'MC', 'ME', 'NL', 'MK', 'NO', 'PL', 'PT', 'RO', 'RU', 'SM', 'RS',
  'SK', 'SI', 'ES', 'SE', 'CH', 'UA', 'GB', 'VA',
]);

/** 标准化 ISO 国家代码 → 规范中文显示名称 */
export const ISO_TO_CHINESE_COUNTRY: Readonly<Record<string, string>> = {
  CN: '中国',
  // 欧洲 M49 44 国
  AL: '阿尔巴尼亚', AD: '安道尔', AT: '奥地利', BY: '白俄罗斯', BE: '比利时',
  BA: '波黑', BG: '保加利亚', HR: '克罗地亚', CZ: '捷克', DK: '丹麦',
  EE: '爱沙尼亚', FI: '芬兰', FR: '法国', DE: '德国', GR: '希腊',
  HU: '匈牙利', IS: '冰岛', IE: '爱尔兰', IT: '意大利', LV: '拉脱维亚',
  LI: '列支敦士登', LT: '立陶宛', LU: '卢森堡', MT: '马耳他', MD: '摩尔多瓦',
  MC: '摩纳哥', ME: '黑山', NL: '荷兰', MK: '北马其顿', NO: '挪威',
  PL: '波兰', PT: '葡萄牙', RO: '罗马尼亚', RU: '俄罗斯', SM: '圣马力诺',
  RS: '塞尔维亚', SK: '斯洛伐克', SI: '斯洛文尼亚', ES: '西班牙', SE: '瑞典',
  CH: '瑞士', UA: '乌克兰', GB: '英国', VA: '梵蒂冈',
  // 欧洲以外常见及本项目已有国家
  JP: '日本', KR: '韩国', KP: '朝鲜', MN: '蒙古', TH: '泰国',
  MY: '马来西亚', SG: '新加坡', VN: '越南', ID: '印度尼西亚', PH: '菲律宾',
  KH: '柬埔寨', LA: '老挝', MM: '缅甸', IN: '印度', NP: '尼泊尔',
  LK: '斯里兰卡', PK: '巴基斯坦', TR: '土耳其', CY: '塞浦路斯', AM: '亚美尼亚',
  GE: '格鲁吉亚', AZ: '阿塞拜疆', KZ: '哈萨克斯坦', UZ: '乌兹别克斯坦',
  KG: '吉尔吉斯斯坦', TJ: '塔吉克斯坦', TM: '土库曼斯坦', QA: '卡塔尔',
  AE: '阿联酋', SA: '沙特阿拉伯', OM: '阿曼', JO: '约旦', IL: '以色列',
  IR: '伊朗', EG: '埃及', MA: '摩洛哥', ZA: '南非', KE: '肯尼亚',
  TZ: '坦桑尼亚', US: '美国', CA: '加拿大', MX: '墨西哥', BR: '巴西',
  AR: '阿根廷', CL: '智利', PE: '秘鲁', CO: '哥伦比亚', AU: '澳大利亚',
  NZ: '新西兰', FJ: '斐济',
};

/**
 * 确定性国家别名 → ISO 3166-1 alpha-2 映射表（小写键；禁止模糊子串猜测）
 * 强制领土约束：所有台湾、新疆、香港、澳门相关写法统一归入 CN（中国）
 */
const COUNTRY_ALIAS_TO_ISO: Readonly<Record<string, string>> = (() => {
  const m: Record<string, string> = {};
  const add = (iso: string, aliases: readonly string[]) => {
    m[iso.toLowerCase()] = iso;
    for (const a of aliases) {
      m[a.trim().toLowerCase()] = iso;
    }
  };
  for (const [iso, zh] of Object.entries(ISO_TO_CHINESE_COUNTRY)) {
    m[iso.toLowerCase()] = iso;
    m[zh.toLowerCase()] = iso;
  }

  // 中国（强制包含台湾省、新疆维吾尔自治区、香港、澳门全部规范与别名，统一归入 CN）
  add('CN', [
    '中国', '中國', '中华人民共和国', '中華人民共和國', 'china', 'prc', 'chn',
    "people's republic of china", 'mainland china',
    '台湾', '台灣', '台湾省', '台灣省', '中国台湾', '中國台灣', '中国台湾省', '中國台灣省', '台湾地区',
    'taiwan', 'tw', 'twn', 'chinese taipei', 'taiwan, china', 'china, taiwan',
    'taiwan, province of china', 'taiwan province of china',
    '中华民国', '中華民國', 'republic of china',
    '新疆', '新疆维吾尔', '新疆维吾尔自治区', '新疆維吾爾自治區', '中国新疆',
    'xinjiang', 'xinjiang uyghur autonomous region', 'xinjiang uygur autonomous region',
    '香港', '中国香港', '香港特别行政区', 'hong kong', 'hk', 'hkg',
    '澳门', '澳門', '中国澳门', '澳门特别行政区', 'macau', 'macao', 'mo', 'mac',
  ]);

  // 欧洲 M49 44 国常见英文、中文与 ISO-3 别名
  add('RU', ['russia', 'russian federation', 'rus', '俄罗斯', '俄羅斯', '俄国']);
  add('GB', ['united kingdom', 'great britain', 'uk', 'gbr', 'britain', 'england', 'scotland', 'wales', '英国', '英國']);
  add('FR', ['france', 'french republic', 'fra', '法国', '法國']);
  add('DE', ['germany', 'deutschland', 'deu', 'ger', '德国', '德國']);
  add('IT', ['italy', 'italia', 'ita', '意大利', '義大利']);
  add('ES', ['spain', 'españa', 'esp', '西班牙']);
  add('PT', ['portugal', 'prt', '葡萄牙']);
  add('CH', ['switzerland', 'suisse', 'schweiz', 'che', '瑞士']);
  add('AT', ['austria', 'österreich', 'aut', '奥地利', '奧地利']);
  add('NL', ['netherlands', 'the netherlands', 'holland', 'nld', '荷兰', '荷蘭']);
  add('BE', ['belgium', 'bel', '比利时', '比利時']);
  add('LU', ['luxembourg', 'lux', '卢森堡', '盧森堡']);
  add('IE', ['ireland', 'republic of ireland', 'irl', '爱尔兰', '愛爾蘭']);
  add('IS', ['iceland', 'isl', '冰岛', '冰島']);
  add('NO', ['norway', 'nor', '挪威']);
  add('SE', ['sweden', 'swe', '瑞典']);
  add('FI', ['finland', 'fin', '芬兰', '芬蘭']);
  add('DK', ['denmark', 'dnk', '丹麦', '丹麥']);
  add('PL', ['poland', 'pol', '波兰', '波蘭']);
  add('CZ', ['czechia', 'czech republic', 'cze', '捷克']);
  add('SK', ['slovakia', 'svk', '斯洛伐克']);
  add('HU', ['hungary', 'hun', '匈牙利']);
  add('RO', ['romania', 'rou', '罗马尼亚', '羅馬尼亞']);
  add('BG', ['bulgaria', 'bgr', '保加利亚', '保加利亞']);
  add('GR', ['greece', 'grc', '希腊', '希臘']);
  add('HR', ['croatia', 'hrv', '克罗地亚', '克羅埃西亞']);
  add('SI', ['slovenia', 'svn', '斯洛文尼亚', '斯洛維尼亞']);
  add('RS', ['serbia', 'srb', '塞尔维亚', '塞爾維亞']);
  add('BA', ['bosnia and herzegovina', 'bosnia', 'bih', '波黑', '波斯尼亚和黑塞哥维那']);
  add('ME', ['montenegro', 'mne', '黑山']);
  add('MK', ['north macedonia', 'macedonia', 'mkd', '北马其顿', '北馬其頓']);
  add('AL', ['albania', 'alb', '阿尔巴尼亚', '阿爾巴尼亞']);
  add('UA', ['ukraine', 'ukr', '乌克兰', '烏克蘭']);
  add('BY', ['belarus', 'blr', '白俄罗斯', '白俄羅斯']);
  add('MD', ['moldova', 'republic of moldova', 'mda', '摩尔多瓦', '摩爾多瓦']);
  add('LT', ['lithuania', 'ltu', '立陶宛']);
  add('LV', ['latvia', 'lva', '拉脱维亚', '拉脫維亞']);
  add('EE', ['estonia', 'est', '爱沙尼亚', '愛沙尼亞']);
  add('MC', ['monaco', 'mco', '摩纳哥', '摩納哥']);
  add('AD', ['andorra', 'and', '安道尔', '安道爾']);
  add('LI', ['liechtenstein', 'lie', '列支敦士登']);
  add('SM', ['san marino', 'smr', '圣马力诺', '聖馬利諾']);
  add('MT', ['malta', 'mlt', '马耳他', '馬爾他']);
  add('VA', ['vatican', 'vatican city', 'holy see', 'vat', '梵蒂冈', '梵蒂岡']);

  // 非欧洲常见国家别名（明确排除 TR / CY 在欧洲之外）
  add('TR', ['turkey', 'türkiye', 'turkiye', 'tur', '土耳其']);
  add('CY', ['cyprus', 'cyp', '塞浦路斯', '賽普勒斯']);
  add('JP', ['japan', 'jpn', '日本']);
  add('KR', ['south korea', 'republic of korea', 'korea', 'kor', '韩国', '韓國']);
  add('AM', ['armenia', 'arm', '亚美尼亚', '亞美尼亞']);
  add('KZ', ['kazakhstan', 'kaz', '哈萨克斯坦', '哈薩克']);
  add('UZ', ['uzbekistan', 'uzb', '乌兹别克斯坦', '烏茲別克']);
  add('TH', ['thailand', 'tha', '泰国', '泰國']);
  add('MY', ['malaysia', 'mys', '马来西亚', '馬來西亞']);
  add('QA', ['qatar', 'qat', '卡塔尔', '卡達']);
  add('SG', ['singapore', 'sgp', '新加坡']);
  add('VN', ['vietnam', 'viet nam', 'vnm', '越南']);
  add('US', ['united states', 'united states of america', 'usa', 'u.s.a.', 'u.s.', '美国', '美國']);
  add('CA', ['canada', 'can', '加拿大']);
  add('AU', ['australia', 'aus', '澳大利亚', '澳洲', '澳大利亞']);
  add('NZ', ['new zealand', 'nzl', '新西兰', '紐西蘭']);
  add('FJ', ['fiji', 'fji', '斐济', '斐濟']);
  add('AE', ['united arab emirates', 'uae', 'are', '阿联酋', '阿拉伯联合酋长国']);
  add('GE', ['georgia', 'geo', '格鲁吉亚']);
  add('AZ', ['azerbaijan', 'aze', '阿塞拜疆']);
  add('KP', ['north korea', 'dprk', 'prk', '朝鲜']);
  add('MN', ['mongolia', 'mng', '蒙古']);
  add('ID', ['indonesia', 'idn', '印度尼西亚', '印尼']);
  add('PH', ['philippines', 'phl', '菲律宾']);
  add('KH', ['cambodia', 'khm', '柬埔寨']);
  add('LA', ['laos', 'lao', '老挝']);
  add('MM', ['myanmar', 'burma', 'mmr', '缅甸']);
  add('IN', ['india', 'ind', '印度']);
  add('NP', ['nepal', 'npl', '尼泊尔']);
  add('LK', ['sri lanka', 'lka', '斯里兰卡']);
  add('PK', ['pakistan', 'pak', '巴基斯坦']);
  add('KG', ['kyrgyzstan', 'kgz', '吉尔吉斯斯坦']);
  add('TJ', ['tajikistan', 'tjk', '塔吉克斯坦']);
  add('TM', ['turkmenistan', 'tkm', '土库曼斯坦']);
  add('SA', ['saudi arabia', 'sau', '沙特', '沙特阿拉伯']);
  add('OM', ['oman', 'omn', '阿曼']);
  add('JO', ['jordan', 'jor', '约旦']);
  add('IL', ['israel', 'isr', '以色列']);
  add('IR', ['iran', 'irn', '伊朗']);
  add('EG', ['egypt', 'egy', '埃及']);
  add('MA', ['morocco', 'mar', '摩洛哥']);
  add('ZA', ['south africa', 'zaf', '南非']);
  add('KE', ['kenya', 'ken', '肯尼亚']);
  add('TZ', ['tanzania', 'tza', '坦桑尼亚']);
  add('MX', ['mexico', 'mex', '墨西哥']);
  add('BR', ['brazil', 'bra', '巴西']);
  add('AR', ['argentina', 'arg', '阿根廷']);
  add('CL', ['chile', 'chl', '智利']);
  add('PE', ['peru', 'per', '秘鲁']);
  add('CO', ['colombia', 'col', '哥伦比亚']);
  return m;
})();

/** 中国 34 个省级行政区标准全称映射表（含简繁体与常见规范英文写法） */
export const CHINA_34_PROVINCES: readonly string[] = [
  '北京市', '天津市', '上海市', '重庆市',
  '河北省', '山西省', '辽宁省', '吉林省', '黑龙江省',
  '江苏省', '浙江省', '安徽省', '福建省', '江西省', '山东省',
  '河南省', '湖北省', '湖南省', '广东省', '海南省',
  '四川省', '贵州省', '云南省', '陕西省', '甘肃省', '青海省', '台湾省',
  '内蒙古自治区', '广西壮族自治区', '西藏自治区', '宁夏回族自治区', '新疆维吾尔自治区',
  '香港特别行政区', '澳门特别行政区',
];

const CHINA_PROVINCE_CANONICAL_MAP: Readonly<Record<string, string>> = (() => {
  const m: Record<string, string> = {};
  const add = (canonical: string, aliases: readonly string[]) => {
    m[canonical.toLowerCase()] = canonical;
    for (const a of aliases) {
      m[a.trim().toLowerCase()] = canonical;
    }
  };

  add('北京市', ['北京', 'beijing', 'peking']);
  add('天津市', ['天津', 'tianjin']);
  add('上海市', ['上海', 'shanghai']);
  add('重庆市', ['重庆', '重慶', '重慶市', 'chongqing']);
  add('河北省', ['河北', 'hebei']);
  add('山西省', ['山西', 'shanxi']);
  add('辽宁省', ['辽宁', '遼寧', '遼寧省', 'liaoning']);
  add('吉林省', ['吉林', 'jilin']);
  add('黑龙江省', ['黑龙江', '黑龍江', '黑龍江省', 'heilongjiang']);
  add('江苏省', ['江苏', '江蘇', '江蘇省', 'jiangsu']);
  add('浙江省', ['浙江', 'zhejiang']);
  add('安徽省', ['安徽', 'anhui']);
  add('福建省', ['福建', 'fujian']);
  add('江西省', ['江西', 'jiangxi']);
  add('山东省', ['山东', '山東', '山東省', 'shandong']);
  add('河南省', ['河南', 'henan']);
  add('湖北省', ['湖北', 'hubei']);
  add('湖南省', ['湖南', 'hunan']);
  add('广东省', ['广东', '廣東', '廣東省', 'guangdong']);
  add('海南省', ['海南', 'hainan']);
  add('四川省', ['四川', 'sichuan']);
  add('贵州省', ['贵州', '貴州', '貴州省', 'guizhou']);
  add('云南省', ['云南', '雲南', '雲南省', 'yunnan']);
  add('陕西省', ['陕西', '陝西', '陝西省', 'shaanxi']);
  add('甘肃省', ['甘肃', '甘肅', '甘肅省', 'gansu']);
  add('青海省', ['青海', 'qinghai']);
  add('台湾省', ['台湾', '台灣', '台灣省', '中国台湾', '中國台灣', 'taiwan', 'tw', 'twn', 'taiwan province']);
  add('内蒙古自治区', ['内蒙古', '內蒙古', '內蒙古自治區', 'inner mongolia', 'nei mongol']);
  add('广西壮族自治区', ['广西', '廣西', '广西壮族', '廣西壯族自治區', 'guangxi', 'guangxi zhuang']);
  add('西藏自治区', ['西藏', '西藏自治區', 'tibet', 'xizang']);
  add('宁夏回族自治区', ['宁夏', '寧夏', '宁夏回族', '寧夏回族自治區', 'ningxia', 'ningxia hui']);
  add('新疆维吾尔自治区', [
    '新疆', '新疆维吾尔', '新疆維吾爾', '新疆維吾爾自治區',
    'xinjiang', 'xinjiang uyghur', 'xinjiang uygur',
    'xinjiang uyghur autonomous region', 'xinjiang uygur autonomous region',
  ]);
  add('香港特别行政区', ['香港', '中国香港', '香港特別行政區', 'hong kong', 'hk']);
  add('澳门特别行政区', ['澳门', '澳門', '中国澳门', '澳門特別行政區', 'macau', 'macao', 'mo']);
  return m;
})();

const CHINA_DIRECT_MUNICIPALITIES = new Set<string>([
  '北京市', '天津市', '上海市', '重庆市', '香港特别行政区', '澳门特别行政区',
]);

export interface NormalizedCountryResult {
  /** 标准 ISO 3166-1 alpha-2 代码；无法可靠归属时为 null */
  countryIso: string | null;
  /** 规范显示名称（已知 ISO 用中文标准名；无法识别的非空原始文本返回 null 作为未归属兜底） */
  countryLabel: string | null;
  /** 原始清理后的国家文本 */
  rawCountry: string | null;
  /** 是否属于联合国 M49 欧洲固定白名单 */
  isEurope: boolean;
  /** 是否属于中国（含台湾省、新疆维吾尔自治区、港澳） */
  isChina: boolean;
  /** 若原始文本既非空也不在已知国家白名单中（如 Kosovo/XK），标记为特殊未归类文本供诊断报告 */
  unrecognizedRawCountry: string | null;
}

/**
 * 独立国家归属标准化函数（绝不混用省级字段，绝不模糊猜测）：
 * - Taiwan / TW / 台湾 / 新疆 / Xinjiang 等强制归属 countryIso = 'CN'
 * - 俄罗斯归入欧洲；土耳其、塞浦路斯不归入欧洲
 */
export function normalizeCountry(
  rawCountry: string | null | undefined
): NormalizedCountryResult {
  const trimmed = (rawCountry ?? '').trim();
  if (!trimmed) {
    return {
      countryIso: null,
      countryLabel: null,
      rawCountry: null,
      isEurope: false,
      isChina: false,
      unrecognizedRawCountry: null,
    };
  }

  const lower = trimmed.toLowerCase();
  const iso = COUNTRY_ALIAS_TO_ISO[lower] ?? null;
  if (!iso) {
    return {
      countryIso: null,
      countryLabel: null,
      rawCountry: trimmed,
      isEurope: false,
      isChina: false,
      unrecognizedRawCountry: trimmed,
    };
  }

  return {
    countryIso: iso,
    countryLabel: ISO_TO_CHINESE_COUNTRY[iso] ?? trimmed,
    rawCountry: trimmed,
    isEurope: EUROPE_M49_ISO_CODES.has(iso),
    isChina: iso === 'CN',
    unrecognizedRawCountry: null,
  };
}

/**
 * 独立省级行政区标准化函数（仅处理显式传入的 province 字段，绝不从 country 或旧 region 推测补填）：
 * - 当 countryIso === 'CN' 时，严格校验并映射至中国 34 个规范全称（含「台湾省」「新疆维吾尔自治区」）
 * - 缺失、空串或非标准白名单文本返回 null（缺失走 direct，绝不伪造归属）
 */
export function normalizeProvince(
  countryIso: string | null,
  rawProvince: string | null | undefined
): string | null {
  const trimmed = (rawProvince ?? '').trim();
  if (!trimmed) {
    return null;
  }
  if (countryIso && countryIso.toUpperCase() === 'CN') {
    const cleaned = trimmed.replace(/^(?:中国|中國|china)[·・\s/-]*/i, '').trim();
    return CHINA_PROVINCE_CANONICAL_MAP[cleaned.toLowerCase()] ?? null;
  }
  return trimmed;
}

export function isEuropeCountryIso(iso: string | null | undefined): boolean {
  return Boolean(iso && EUROPE_M49_ISO_CODES.has(iso.toUpperCase()));
}

/** 兼容导出：返回标准化国家显示名（未知回退「未标注国家」） */
export function normalizeCountryName(rawCountry: string | null | undefined): string {
  const res = normalizeCountry(rawCountry);
  return res.countryLabel ?? res.rawCountry ?? UNKNOWN_COUNTRY_LABEL;
}

/** 兼容导出：兼容旧调用签名 normalizeProvinceName(countryName, rawProvince) */
export function normalizeProvinceName(
  countryOrIso: string,
  rawProvince: string | null | undefined
): string | null {
  const iso = normalizeCountry(countryOrIso).countryIso;
  return normalizeProvince(iso, rawProvince);
}

export function isChinaDirectMunicipality(
  countryOrIso: string,
  canonicalProvince: string | null
): boolean {
  const iso = normalizeCountry(countryOrIso).countryIso;
  return Boolean(
    iso === 'CN' &&
      canonicalProvince &&
      CHINA_DIRECT_MUNICIPALITIES.has(canonicalProvince)
  );
}

export type AdminRootScopeType = 'china-province' | 'china-direct' | 'country';

export interface NormalizedAdminRegion {
  countryIso: string | null;
  country: string;
  isChina: boolean;
  isEurope: boolean;
  /** 仅来自显式 location.province；绝不从 country / region / name / lnglat 补造 */
  province: string | null;
  city: string | null;
  legacyRegion: string | null;
  isDirectMunicipality: boolean;
  rootScopeType: AdminRootScopeType;
  unrecognizedRawCountry: string | null;
}

export function normalizeAdministrativeRegion(
  location: Pick<LocationMapCard, 'country' | 'province' | 'city' | 'region'>
): NormalizedAdminRegion {
  const countryInfo = normalizeCountry(location.country);
  const province = normalizeProvince(countryInfo.countryIso, location.province);
  const isDirectMunicipality = Boolean(
    countryInfo.isChina && province && CHINA_DIRECT_MUNICIPALITIES.has(province)
  );

  const rawCity = (location.city ?? '').trim() || null;
  const city =
    rawCity && province && rawCity === province && isDirectMunicipality
      ? null
      : rawCity;

  const rootScopeType: AdminRootScopeType = countryInfo.isChina
    ? province
      ? 'china-province'
      : 'china-direct'
    : 'country';

  return {
    countryIso: countryInfo.countryIso,
    country: countryInfo.countryLabel ?? UNKNOWN_COUNTRY_LABEL,
    isChina: countryInfo.isChina,
    isEurope: countryInfo.isEurope,
    province,
    city,
    legacyRegion: (location.region ?? '').trim() || null,
    isDirectMunicipality,
    rootScopeType,
    unrecognizedRawCountry: countryInfo.unrecognizedRawCountry,
  };
}
