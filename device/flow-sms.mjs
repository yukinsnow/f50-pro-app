// Pure, text-only parser. Errors never include the input or the configured keyword.
const reject = (message = '未识别到明确的剩余流量') => { throw new Error(message); };
const ambiguous = () => reject('流量信息有歧义');
const inconsistent = () => reject('流量数据不一致');
const units = { tb: 1024, t: 1024, gb: 1, g: 1, mb: 1 / 1024, m: 1 / 1024, kb: 1 / 1048576, k: 1 / 1048576 };
const restricted = /(?:定向|专属|专用|非通用|限用|仅限|视频|音乐|游戏|社交|抖音|微信|腾讯|爱奇艺|优酷|芒果|咪咕|哔哩|快手|微博|头条|校园|区域|省内|本地|漫游|夜间|夜晚|闲时|忙时|凌晨|假日|周末|直播|学习|出行|外卖|阅读|购物|导航|地图|教育|办公|体育|健康|动漫|资讯|邮箱|云盘|流媒体|指定|特定|\b(?:non[ -]?general|targeted|directed|dedicated|exclusive|specific|restricted|limited|social|social media|video|streaming|music|gaming|game|youtube|tiktok|facebook|whatsapp|instagram|netflix|apps?|applications?|spotify|twitter|snapchat|linkedin|pinterest|reddit|telegram|uber|night(?:time)?|midnight|off[ -]?peak|weekdays?|weekends?|weekend|roaming|hotspot|local(?: only)?|regional|campus|student|selected apps|certain apps|education|learning|navigation|maps|travel|shopping|news|sports|entertainment|reading|cloud|sponsor(?:ed)?|zero[ -]?rated)\b)/;
const general = /(?<!非)通用|(?:国内|全国|普通|基础)(?:上网|数据)?流量|\b(?:general|regular|standard|anytime|unrestricted|all[ -]purpose|open access|main data|main allowance|domestic|national|nationwide)\b/;
const credential = /验证码|校验码|确认码|激活码|授权码|验证密码|动态(?:码|口令|密码)|登录码|随机码|安全码|服务密码|短信密码|密码|\b(?:otp|pin|passcode|password|verification|one[ -]time|security code|login code|authentication code|verification code|confirmation code|access code|auth code|authcode|confirmation number|one-time passcode|2fa|two[ -]factor)\b|\b(?:code|otp|pin)\s*(?:is|[:=])?\s*\d{4,8}\b|\b\d{4,8}\s+(?:is|as)\s+your\s+(?:verification|security|confirmation|login|one-time)\s+code\b|(?:\bdo not|\bdon't|\bnever)\s+share\b[^.!?]{0,30}\bcode\b/i;
const promotion = /https?:\/\/|www\.|优惠|促销|限时|特惠|福利|活动|领取|领券|抢购|秒杀|抽奖|中奖|兑换|积分商城|订购|退订|办理|购买|选购|续订|续费|立享|点击|推荐|免费送|充\d+送|首月|低至|仅需|折扣|红包|签到|即送|狂送|免费|特价|原价|现价|补贴|话费券|流量券|(?:回复|回)\s*(?:td|t)\b|\b(?:offers?|deals?|sale|buy|purchase|subscribe|unsubscribe|opt[ -]?out|discount|promotion|promotional|promo|claim|redeem|recharge|upgrade|click|visit|win|order now|limited time|today only|hurry|free|reply stop|save|congratulations|congrats|act now|don't miss|don’t miss|you(?:'ve| have)? been selected)\b/i;
const failure = /指令|命令|有误|错误|失败|无效|异常|未成功|无法|未开通|未激活|未启用|不支持|不能识别|请重试|请稍后(?:再)?重?试|系统(?:繁)?忙|超时|维护中|暂停服务|未查询到|查询不到|获取失败|操作失败|号码有误|参数错误|\b(?:invalid|incorrect|unknown|unsupported|unrecogni[sz]ed|failed|failure|error|unavailable|wrong|cannot|can't|could not|unable)\b|\bnot (?:supported|valid|found|recogni[sz]ed|available)\b|\btry again\b/i;
const command = /(?:回复|发送|编辑)\s*(?:短信\s*)?["']?[a-z0-9]{1,15}["']?\s*(?:至|到|查询|获取|办理|订购|退订)|(?:回复|发送|编辑)\s*(?:(?:帮助|菜单|查询|流量|套餐)|(?:help|menu|status|info)\b)|(?:查询|办理|订购|退订)(?:流量|套餐)?\s*(?:请|可)?\s*(?:回复|发送|编辑)|\b(?:reply|text|send)\b[^.!?\n]{0,30}\bto\s+\d{3,}\b|\breply\s+(?:help|menu|start|info|status|balance|usage|data)\b/i;
const additive = /(?:另有|另含|另送|另赠|赠送|加送|再赠|其他|其余|额外|外加|再送|\b(?:additional|extra|another)\b)/i;
const money = /余额|话费|金额|费用|套餐费|月费|服务费|功能费|信息费|流量费|通话费|资费|月租|账单|钱包|充值|扣费|欠费|预存|押金|元(?!素|旦|宵)|块钱|[$€£¥]|\b(?:balance|credit|bill|billing|currency|money|usd|eur|rmb|cny|charge|charges|charged|fee|fees|payment|paid|invoice|debit|wallet|price|cost|top[ -]?up)\b/i;
const dataBalance = /(?:流量|数据流量|上网流量)(?:账户)?(?:可用|剩余)?余额|(?:total\s+)?(?:mobile\s+data|data|internet|traffic)\s+(?:(?:allowance|quota)\s+)?balance\b|\bbalance\s+of\s+(?:your\s+)?(?:mobile\s+data|data|internet)\b/gi;
const thresholdBefore = /(?:不超过|不少于|不低于|不多于|不大于|不小于|不足|低于|少于|不到|小于|超过|大于|至少|至多|最多|最少|高达|最高|可达|将近|接近|约|大约|大概|近|左右|[<>≤≥~≈])[\s:：=为是有]*[.,]?\d/i;
const thresholdAfter = /(?:(?:\d+(?:[.,]\d+)*|\.\d+)\s*(?:tb|gb|mb|kb|[tgmk]))\s*(?:\+|左右|上下|以上|以下|以内|起|封顶|approximately|approx\.?|about|roughly|or more|or less)/i;
const approxNote = /[（(]\s*(?:约|大约|大概|近似|估计|左右|approx\.?|about|approximately|estimated|roughly)\s*[）)]/i;
const boundBefore = /(?:\b(?:under|below|above|over|less than|more than|at least|at most|up to|about|approximately|around|roughly|nearly|almost|estimated)\b|\bapprox(?:\.|imately)?)\s*(?:of\s+)?[.,]?\d/i;
const rangeBefore = /\d+(?:[.,]\d+)*(?:\s*(?:tb|gb|mb|kb|[tgmk]))?\s*(?:-|–|—|~|至|到|to)\s*\d+(?:[.,]\d+)*\s*(?:tb|gb|mb|kb|[tgmk])(?![a-z])/i;
const negation = /没有(?:剩余|可用)?(?:通用)?流量|无剩余|暂无(?:剩余)?流量|没有剩余|无可用流量|流量(?:已)?(?:用完|用尽)|流量耗尽|\bno\s+(?:(?:data|remaining)\s+){0,2}(?:remaining|left|unused|data)\b|\bnone remaining\b|\bout of data\b|\bdata (?:is )?(?:exhausted|depleted|used up)\b/i;

function normalize(value) {
  const prepared = value.replace(/([0-9０-９])，(?=[0-9０-９])/g, '$1,').replace(/，/g, '、');
  return prepared.normalize('NFKC').toLowerCase()
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[[]【〔]/g, ' ').replace(/[\]】〕]/g, ' ')
    .replace(/[^\S\n]+/g, ' ').trim();
}

function maskDataBalance(s) {
  return s.replace(new RegExp(dataBalance.source, 'gi'), ' R ');
}

function labels(s) {
  return s
    .replace(/^\s*(?:(?:out\s+)?of|from)\s+(?:the\s+|your\s+)?(?=\0)/i, ' T ')
    // Suffix-only plan-size spelling must be processed before removing "plan".
    .replace(/(\0\s+(?:(?:data|monthly|mobile|phone)\s+)?(?:plan|package|bundle))\s*$/g, '$1 T ')
    .replace(/(\0\s*(?:的)?(?:流量)?套餐)\s*$/g, '$1 T ')
    .replace(new RegExp(dataBalance.source, 'gi'), ' R ')
    // Headings such as "流量使用情况" / "usage details" are not used amounts.
    .replace(/(?:流量)?(?:使用|用量|消耗|耗费)(?:情况|详情|明细|记录|信息|统计|查询|概览|总览)/g, ' ')
    .replace(/\b(?:(?:data|internet|traffic|mobile\s+data)\s+)?(?:usage|consumption)\s+(?:summary|overview|details?|detail|history|report|information|info|status|breakdown)\b/gi, ' ')
    // Explicit data-balance and "remaining quota/allowance" phrases, before generic labels.
    .replace(/\b(?:total\s+)?(?:data\s+)?(?:remaining|unused|available|left)\s+(?:data\s+)?(?:allowance|quota|balance)\b|\b(?:total\s+)?(?:data\s+)?(?:allowance|quota|balance)\s+(?:remaining|left|unused|available)\b|\b(?:total\s+(?:data\s+)?(?:remaining|left|unused|available)(?:\s+(?:data|allowance|quota|balance))*|(?:data\s+)?total\s+remaining(?:\s+(?:data|allowance|quota|balance))*|remaining\s+total(?:\s+(?:data|allowance|quota|balance))*|remaining\s+data\s+total)\b/gi, ' R ')
    .replace(/\b(?:not\s+used|never\s+used)\b/gi, ' R ')
    .replace(/(?:尚未|未|可|可以|尚可|能)\s*使用(?:的)?(?:流量)?/g, ' R ')
    .replace(/(?:总共|共计|总计|一共|总)?\s*剩余(?:的)?(?:总共|共计|总计|一共|总)?(?:(?:通用|国内|全国|普通|基础)\s*)*(?:上网流量|数据流量|流量|量|额度)?(?:(?:总共有|总共|一共有|一共|共有|合计|共计|总计|总量|总流量|总数|总额度|总额|配额|额度|共|有|为|是)\s*)*/g, ' R ')
    .replace(/可用(?:流量|余量|量)?|还剩(?:下)?|剩下|剩(?![余下])|余下|余量|仅剩|结余|尚余|尚有|还有|仍有|还余|仅余/g, ' R ')
    .replace(/\b(?:remaining|remains?|unused|available|left(?:over)?)\b/gi, ' R ')
    // "usage allowance", "data quota" and "data limit" name the allowance, not its use.
    .replace(/\b(?:usage|data|plan|monthly|internet|traffic)\s+(?:allowance|quota|limit)\b/gi, ' T ')
    // "total usage" is a used amount, not the plan's total allowance.
    .replace(/\b(?:total|overall)\s+(?:data\s+)?(?:usage|used|consumption|spent|consumed)\b/gi, ' U ')
    .replace(/(?:已(?:经)?(?:使用|用掉|消耗|耗用|用)(?:了|量)?|使用了?|使用量|已用量|用量|消耗(?:量)?|耗费|累计使用(?:量)?|用了|用去)/g, ' U ')
    .replace(/\b(?:used|usage|consumed|consumption|spent)\b/gi, ' U ')
    .replace(/\b(?:plan\s+includes|includes|including|comes\s+with|plan\s+size)\b/gi, ' T ')
    .replace(/(?:总额度|总流量|总量|总数|总计|总共(?:有)?|一共(?:有)?|合计|共计|包含|内含|共有|含有|含(?:有)?|总额|配额|额度)/g, ' T ')
    .replace(/\b(?:total|included|allowance|quota|limit|cap)\b/gi, ' T ')
    // Words between a role and its amount, or around a pair separator.
    .replace(/\b(?:of which|which|you've|you have|you're|you are|youre|you|your|have|has|had|got|currently|current|now|still|please|is|are|was|were|been|the|an|this|that|these|those|for|on|in|with|my|our|as|at|plan|package|bundle|data|internet|traffic|mobile|monthly|general|regular|standard|unrestricted|all[ -]purpose|domestic|national|nationwide|anytime|targeted|directed|dedicated|exclusive|specific|limited|unlimited|social|video|streaming|music|gaming|summary|overview|details?|detail|history|report|status|information|info|breakdown|approx\.?)\b/gi, ' ')
    .replace(/套餐内?|包内|套内|本月|当月|本期|本次|全国|国内|通用|普通|基础|移动|手机|上网|数据|流量|提醒|通知|短信|详情|查询结果|结果|如下|显示为|显示|情况|状态|概览|总览|明细|记录|统计|目前|您|你|的|了|有|共|为|是|大约|大概|约|仅|只|目前|当前|现在|仍(?:有)?/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\bR(?:\s+R)+\b/g, ' R ')
    .replace(/\bU(?:\s+U)+\b/g, ' U ')
    .replace(/\bT(?:\s+T)+\b/g, ' T ')
    .trim();
}

function rolesIn(s) { return s.match(/[RUTA]/g) || []; }
const bare = s => s.replace(/[:=;,./!?]+/g, ' ').replace(/\s+/g, ' ').trim();
const endRole = s => bare(s).match(/(?:^|\s)([RUTA])$/)?.[1];
const startRole = s => bare(s).match(/^([RUTA])(?:\s|$)/)?.[1];

function markAnchor(s, key) {
  const at = s.indexOf(key);
  if (at < 0 || s.indexOf(key, at + key.length) >= 0) reject('剩余关键字不明确');
  const keyLabels = labels(key);
  const keyRoles = rolesIn(keyLabels);
  if (keyRoles.includes('U') || (keyRoles.includes('T') && !keyRoles.includes('R')))
    reject('剩余关键字不明确');
  if (restricted.test(key) || credential.test(key) || promotion.test(key) || failure.test(key)
      || money.test(maskDataBalance(key)) || (general.test(key) && !keyRoles.includes('R')))
    reject('剩余关键字不明确');
  const after = s.slice(at + key.length);
  const gap = after.match(/^\s*[:=,，、;；،؛]?\s*/)[0];
  if (!/^[+-]?\d/.test(after.slice(gap.length))) reject('剩余关键字后缺少流量值');
  if (/^-/.test(after.slice(gap.length))) ambiguous();
  let start = at;
  if (keyRoles.includes('R')) {
    // "Total remaining", "总剩余", "Total data balance": the modifier leads
    // the keyword, so it must not turn back into a separate total/remaining role.
    for (;;) {
      const prefix = s.slice(0, start);
      const m = prefix.match(/(?:(?:^|\s)(?:total|overall|current|currently|still|only|all)\s+|(?:总|总共|共计|总计|合计|目前|当前|现在|仍|仅|只)\s*)$/i);
      if (!m) break;
      start -= m[0].length;
    }
  }
  return s.slice(0, start) + ' '.repeat(at + key.length - start) + gap + ' A ' + after.slice(gap.length);
}

function parseNumber(number) {
  if (/^\d+$/.test(number)) return Number(number);
  if (/^\.\d+$/.test(number)) return Number(number);
  if (/^\d+\.\d+$/.test(number)) return Number(number);
  if (/^\d+,\d+$/.test(number)) {
    // 1,234 could be a thousands grouping in some locales. A leading zero or
    // non-three-digit fraction is a decimal comma; the former case is unsafe.
    if (/^[1-9]\d{0,2},\d{3}$/.test(number)) ambiguous();
    return Number(number.replace(',', '.'));
  }
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(number)) return Number(number.replace(/,/g, ''));
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(number)) return Number(number.replace(/\./g, '').replace(',', '.'));
  ambiguous();
}

function readAmount(token, index, input) {
  const [, number, unit] = token.match(/^([\d.,]+)\s*([a-z]+)$/);
  const before = input.slice(0, index);
  const after = input.slice(index + token.length);
  if (/\d\s*$|(?:\.\.|,,)\s*$|\d[.,]\s*$/.test(before)
      || (before.endsWith('.') && number.startsWith('.'))
      || /[+±]\s*$/.test(before)
      || /(-|−)\s*$/.test(before)
      || /^\s*(?:\/\s*(?:s(?:ec)?\b|秒|月|month|mo\b|天|日|周|年|day|week|year)|每秒|每月|每日|每年|网络|网速|速率|会员|分钟|元|%|per\s+(?:second|sec|hour|day|week|month|year)|a\s+(?:day|week|month|year))/.test(after)) ambiguous();
  const value = parseNumber(number) * units[unit];
  if (!Number.isFinite(value)) ambiguous();
  return value;
}

function segmentInfo(seg) {
  const roles = rolesIn(seg);
  if (!roles.length) return {};
  if (seg.includes('/')) {
    if ((seg.match(/\//g) || []).length !== 1 || roles.length > 2) ambiguous();
    const [left, right] = seg.split('/');
    const prev = endRole(left);
    const next = startRole(right);
    if ((prev ? 1 : 0) + (next ? 1 : 0) !== roles.length) ambiguous();
    return { prev, next };
  }
  if (roles.length > 1) ambiguous();
  const role = roles[0];
  const starts = startRole(seg) === role;
  const ends = endRole(seg) === role;
  if (starts && ends) return { shared: role };
  if (starts) return { prev: role };
  if (ends) return { next: role };
  ambiguous();
}

function dividerInfo(seg) {
  const clean = seg.replace(/[:=;,.!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = clean.match(/^(?:([RUTA])\s*)?(?:\/|(?:(?:out\s+)?of|from))\s*([RUTA])?$/);
  return m ? { prev: m[1], next: m[2] } : null;
}

function readGroup(parts, values, record) {
  const n = values.length;
  const sameRole = (a, b) => (a === 'A' ? 'R' : a) === (b === 'A' ? 'R' : b);
  const header = parts[0].match(/^\s*([RUTA])\s*\/\s*([RUTA])\s*[:=]?\s*$/);
  const divider = n === 2 && !header ? dividerInfo(parts[1]) : null;
  if (header) {
    if (rolesIn(parts[2]).length > 1) ambiguous();
    if (rolesIn(parts[2]).length) {
      const tail = startRole(parts[2]) || endRole(parts[2]);
      if (!sameRole(tail, header[2])) ambiguous();
    }
    record(header[1], values[0]);
    record(header[2], values[1]);
    return;
  }
  if (divider) {
    if (rolesIn(parts[0]).length > 1 || rolesIn(parts[2]).length > 1) ambiguous();
    const before = endRole(parts[0]);
    const after = startRole(parts[2]);
    if (before && divider.prev && !sameRole(before, divider.prev)) ambiguous();
    if (after && divider.next && !sameRole(after, divider.next)) ambiguous();
    const left = before || divider.prev;
    const right = after || divider.next;
    if (left && right) {
      if (sameRole(left, right)) ambiguous();
      record(left, values[0]);
      record(right, values[1]);
    } else if (left && left !== 'T') {
      record(left, values[0]);
      record('T', values[1]);
    } else if (!left && !divider.next && (after === 'R' || after === 'U')) {
      // "3GB of 5GB remaining" / "1GB of 5GB used": the first amount is
      // the subject and the second is the allowance it came from.
      record(after, values[0]);
      record('T', values[1]);
    } else {
      // "3GB / 5GB" and "3GB of 5GB total" cannot identify the first number.
      ambiguous();
    }
    return;
  }
  if (rolesIn(parts[0]).length > 1 || rolesIn(parts[n]).length > 1) ambiguous();
  const left = Array(n), right = Array(n);
  left[0] = endRole(parts[0]);
  right[n - 1] = startRole(parts[n]) || endRole(parts[n]);
  for (let i = 1; i < n; i++) {
    const info = segmentInfo(parts[i]);
    if (info.shared) {
      if (left[i - 1]) {
        if (left[i] && !sameRole(left[i], info.shared)) ambiguous();
        left[i] = info.shared;
      } else {
        if (right[i - 1] && !sameRole(right[i - 1], info.shared)) ambiguous();
        right[i - 1] = info.shared;
      }
    } else {
      if (info.prev) {
        if (right[i - 1] && !sameRole(right[i - 1], info.prev)) ambiguous();
        right[i - 1] = info.prev;
      }
      if (info.next) {
        if (left[i] && !sameRole(left[i], info.next)) ambiguous();
        left[i] = info.next;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (left[i] && right[i] && !sameRole(left[i], right[i])) ambiguous();
    const role = (left[i] === 'A' || right[i] === 'A') ? 'A' : (left[i] || right[i]);
    record(role, values[i]);
  }
}

function expandParentheses(s) {
  let guard = 0;
  while (/[()]/.test(s)) {
    const m = /\(([^()]*)\)/.exec(s);
    if (!m) reject('括号不完整');
    const inner = m[1].trim();
    let replacement = ' ';
    if (inner) {
      const hasQuantity = inner.includes('\0');
      const roleCount = rolesIn(labels(inner)).length;
      const special = restricted.test(inner);
      const common = general.test(inner);
      if (!hasQuantity) {
        if (roleCount || special || common) replacement = ' ' + inner + ' ';
      } else {
        let start = m.index, end = m.index + m[0].length;
        while (start > 0 && !/[,;.!?。；\n、|]/.test(s[start - 1])) start--;
        while (end < s.length && !/[,;.!?。；\n、|]/.test(s[end])) end++;
        const outer = s.slice(start, m.index) + s.slice(m.index + m[0].length, end);
        const outerRoleList = rolesIn(labels(outer));
        const outerRole = outerRoleList.length === 1 && !outer.includes('\0');
        // Keep the surrounding scope when a parenthetical is the only place
        // carrying the amount. Split it off when it has its own scope or
        // separates a second field (e.g. "5GB general (used 1GB)").
        const separate = (special && !(common && outerRole))
          || (common && (restricted.test(outer) || roleCount > 0 || outer.includes('\0')))
          || (roleCount > 0 && outer.includes('\0'));
        let content = inner;
        if (!separate && outerRole) {
          const pieces = inner.split(/([,、;；|/])/);
          const unlabelled = pieces.some(piece => piece.includes('\0'))
            && pieces.every(piece => !piece.includes('\0') || rolesIn(labels(piece)).length === 0);
          if (unlabelled) {
            const role = outerRoleList[0];
            content = pieces.map(piece => piece.includes('\0') ? role + ' ' + piece : piece).join('');
          }
        }
        replacement = separate ? ' , ' + inner + ' , ' : ' ' + content + ' ';
      }
    }
    s = s.slice(0, m.index) + replacement + s.slice(m.index + m[0].length);
    if (++guard > 100) reject('括号内容过多');
  }
  return s;
}

function splitScopedSlashes(s) {
  const pieces = s.split('/');
  if (pieces.length < 2) return s;
  let out = pieces[0];
  for (let i = 1; i < pieces.length; i++) {
    const left = pieces[i - 1], right = pieces[i];
    const bothScoped = (restricted.test(left) || general.test(left))
      && (restricted.test(right) || general.test(right));
    out += (bothScoped && left.includes('\0') && right.includes('\0') ? ', ' : '/') + right;
  }
  return out;
}

function splitMixedHeaders(s) {
  return s.replace(/([^,;.!?。；\n、|:]+):/g, (match, prefix, offset, whole) => {
    if (!prefix.includes('\0') && restricted.test(prefix) && general.test(prefix)
        && whole.slice(offset + match.length).includes('\0')) return prefix + ' , ';
    return match;
  });
}

function runParse(text, { anchor = '', totalGB = null } = {}) {
  if (typeof text !== 'string' || !text || text.length > 8192 || text.includes('\0')
      || typeof anchor !== 'string' || anchor.length > 128) reject('短信或关键字无效');
  if (totalGB !== null && (typeof totalGB !== 'number' || !Number.isFinite(totalGB) || totalGB <= 0))
    reject('总量参数无效');
  let s = normalize(text);
  const key = normalize(anchor);
  if (!s || credential.test(s) || promotion.test(s) || failure.test(s))
    reject('不是有效的流量查询回复');
  const instruction = command.exec(s);
  if (instruction && !/(?:\d+(?:[.,]\d+)*|\.\d+)\s*(?:tb|gb|mb|kb|[tgmk])(?![a-z])/.test(s.slice(0, instruction.index)))
    reject('不是有效的流量查询回复');
  if (money.test(maskDataBalance(s))) reject('疑似话费或余额信息');
  if (negation.test(s)) reject('未识别到明确的剩余流量');
  // Negated targeted wording means unrestricted/general data.
  s = s.replace(/非定向(?:流量)?|不含定向(?:流量)?|不包括定向(?:流量)?|除定向外(?:的)?/gi, ' 通用 ');
  s = s.replace(/\bnon[ -]?targeted\b|\bnot (?:targeted|restricted)\b/gi, ' general ');
  if (thresholdBefore.test(s) || thresholdAfter.test(s) || boundBefore.test(s) || rangeBefore.test(s) || approxNote.test(s))
    reject('流量值为范围或近似值');
  // Generation, not a gigabyte amount. Only remove it in clearly non-unit context.
  s = s.replace(/\b[2-5]g(?=\s*(?:网络|套餐|用户|客户|手机卡|服务|信号|双卡|号段|手机|终端|设备|时代|流量套餐))/g, ' ');
  s = s.replace(/\b[2-5]g(?=\s*(?:(?:data\s+)?(?:network|plan|sim|users?|customers?|signal|service|phone|device|subscription)))/g, ' ');
  s = s.replace(/(?:支持|使用|开通|升级|处于|接入|连接|为)\s*[2-5]g(?![a-z])/g, ' ');
  s = s.replace(/\b[2-5]g(?=\s*(?:[/+、或和]|and|or)\s*[2-5]g(?![a-z]))/g, ' ');
  if (/\b[2-5]g\s*流量/.test(s)) ambiguous();
  if (key) s = markAnchor(s, key);
  const anchoredGeneral = !!key && general.test(key) && !restricted.test(key);

  const amounts = [];
  s = s.replace(/(?:\d+(?:[.,]\d+)*|\.\d+)\s*(?:tb|gb|mb|kb|[tgmk])(?![a-z])/g, (token, index, input) => {
    amounts.push(readAmount(token, index, input));
    return '\0';
  });
  // A malformed quantity (e.g. 3GBx) must not let a different valid quantity win.
  if (/(?:\d+(?:[.,]\d+)*|\.\d+)\s*(?:tb|gb|mb|kb|[tgmk])/.test(s)) ambiguous();
  s = expandParentheses(s);
  s = splitScopedSlashes(s);
  s = splitMixedHeaders(s);

  const found = {};
  const limitedFound = {};
  const hasRestricted = restricted.test(s);
  let scope = hasRestricted ? 'unknown' : 'general';
  let anchored = false;
  let ambiguousScopeAmount = false;

  function record(role, value) {
    if (!role) ambiguous();
    if (role === 'A') { anchored = true; role = 'R'; }
    if (found[role] !== undefined) ambiguous();
    found[role] = value;
  }
  function recordLimited(role, value) {
    if (!role) return;
    if (role === 'A') ambiguous();
    if (limitedFound[role] !== undefined) ambiguous();
    limitedFound[role] = value;
  }

  let cursor = 0;
  const clauses = s.split(/[,;.!?。；\n、|]+/);
  for (const raw of clauses) {
    let clause = raw.trim();
    if (!clause) continue;
    const count = (clause.match(/\0/g) || []).length;
    const special = restricted.test(clause);
    const common = general.test(clause) || (anchoredGeneral && clause.includes('A'));
    if (special && common) {
      if (!count) { scope = 'unknown'; continue; }
      ambiguous();
    }
    if (special) scope = 'restricted';
    else if (common) scope = 'general';
    if (!count) continue;
    const values = amounts.slice(cursor, cursor += count);
    if (scope === 'restricted') {
      const parts = labels(clause).split('\0');
      if (rolesIn(parts.join(' ')).length) readGroup(parts, values, recordLimited);
      else if (count === 1 && /(?:^|[^a-z])(?:data|internet|traffic|mobile\s+data|plan|package|bundle)(?:[^a-z]|$)|流量|套餐|数据/.test(clause))
        recordLimited('T', values[0]);
      continue;
    }
    if (scope === 'unknown') { ambiguousScopeAmount = true; continue; }
    if (scope === 'general' && additive.test(clause)) ambiguous();
    const labeled = labels(clause);
    const parts = labeled.split('\0');
    // An explicitly general/data-labelled clause with one unlabeled amount is a plan size.
    const bareData = /(?:^|[^a-z])(?:data|internet|traffic|mobile\s+data|plan|package|bundle)(?:[^a-z]|$)|流量|套餐|数据/.test(clause)
      && /^[\s:=\-–—]*\0[\s:=\-–—]*$/.test(labeled);
    if (count === 1 && rolesIn(labeled).length === 0 && (common || bareData)) parts[0] = 'T';
    readGroup(parts, values, record);
  }
  if (cursor !== amounts.length) ambiguous();
  if (key && !anchored) reject('未匹配明确的剩余流量');
  const { R: limitedRemaining, U: limitedUsed, T: limitedTotal } = limitedFound;
  if (limitedTotal !== undefined
      && (limitedTotal <= 0 || limitedRemaining > limitedTotal || limitedUsed > limitedTotal)) inconsistent();
  if (limitedRemaining !== undefined && limitedUsed !== undefined && limitedTotal !== undefined
      && Math.abs(limitedRemaining + limitedUsed - limitedTotal) > 1e-6) inconsistent();
  const { R: remaining, U: used, T: total } = found;
  if (total !== undefined && (total <= 0 || remaining > total || used > total)) inconsistent();
  if (remaining !== undefined) {
    if (used !== undefined && total !== undefined && Math.abs(remaining + used - total) > 1e-6) inconsistent();
    return { remainingGB: remaining };
  }
  const limit = total ?? totalGB;
  if (used === undefined || limit === null || (total === undefined && ambiguousScopeAmount)) reject();
  if (used > limit) inconsistent();
  return { remainingGB: Number((limit - used).toPrecision(15)) };
}

function conciseError(text, anchor, original) {
  const message = typeof original === 'string' && /^[\u3400-\u9fff]+$/.test(original)
    ? original : '无法可靠解析';
  const seeds = [];
  if (typeof text === 'string' && text.length <= 40) {
    const n = normalize(text).replace(/\s+/g, '');
    if (n) seeds.push(n);
  }
  if (typeof anchor === 'string' && anchor.length <= 40) {
    const n = normalize(anchor).replace(/\s+/g, '');
    if (n) seeds.push(n);
  }
  const choices = [message, '无法可靠解析', '解析失败', '输入不符合要求', '结果不可用', '请检查输入', '数据不足', '请求未完成'];
  return choices.find(c => seeds.every(n => !c.includes(n))) || '请检查输入参数';
}

export function parseUsage(text, options = {}) {
  try {
    const opts = options && typeof options === 'object' ? options : {};
    return runParse(text, opts);
  } catch (error) {
    const anchor = options && typeof options === 'object' ? options.anchor : '';
    const original = error instanceof Error ? error.message : '';
    throw new Error(conciseError(text, anchor, original));
  }
}
