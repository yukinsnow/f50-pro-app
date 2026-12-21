import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUsage } from '../device/flow-sms.mjs';

function check(label, text, expected, options) {
  let result;
  try {
    result = parseUsage(text, options);
  } catch (error) {
    throw new Error(`${label}: unexpected rejection: ${error.message}`);
  }
  assert.deepEqual(Object.keys(result), ['remainingGB'], label);
  assert.equal(typeof result.remainingGB, 'number', label);
  assert.ok(Number.isFinite(result.remainingGB), label);
  assert.ok(Math.abs(result.remainingGB - expected) <= 1e-12,
    `${label}: got ${result.remainingGB}, expected ${expected}`);
}

function reject(label, text, options, expected) {
  let error;
  try {
    parseUsage(text, options);
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof Error, `${label}: should throw`);
  assert.match(error.message, /^[\u3400-\u9fff]+$/, `${label}: ${error.message}`);
  assert.ok(error.message.length > 0 && error.message.length <= 24, `${label}: ${error.message}`);
  if (typeof text === 'string' && text.trim()) {
    assert.ok(!error.message.includes(text.trim()), `${label}: error echoed input`);
  }
  if (options && typeof options === 'object' && typeof options.anchor === 'string'
      && options.anchor.trim()) {
    assert.ok(!error.message.includes(options.anchor.trim()), `${label}: error echoed anchor`);
  }
  if (expected) assert.match(error.message, expected, label);
}

test('中文通用流量：常见语序、标点和单位', () => {
  const cases = [
    ['基本语序', '您本月剩余通用流量 3.5GB', 3.5],
    ['冒号', '通用流量剩余：3.5 GB', 3.5],
    ['为字句号', '本月剩余通用流量为3.5GB。', 3.5],
    ['省略通用字样', '流量剩余3GB', 3],
    ['前置还剩', '还剩 256MB 通用流量', 0.25],
    ['可用流量', '可用流量：1TB', 1024],
    ['流量余额', '通用流量余额1GB', 1],
    ['还有', '您还有 1.5G 通用流量', 1.5],
    ['后置还剩', '通用流量还剩512M', 0.5],
    ['单字K', '剩余通用流量100K', 100 / 1048576],
    ['TB小数', '剩余 0.5TB', 512],
    ['单字T', '剩余2T', 2048],
    ['MB整数', '剩余2048MB', 2],
    ['KB整数', '剩余1048576KB', 1],
    ['单字K整数', '剩余1048576K', 1],
    ['单字K小数', '剩余524288K', 0.5],
    ['逗号小数', '剩余1,5GB', 1.5],
    ['逗号小数空格', '剩余 0,5 GB', 0.5],
    ['千分位加小数', '剩余1,024.5MB', 1024.5 / 1024],
    ['两位小数逗号', '剩余12,34GB', 12.34],
    ['四位小数逗号', '剩余1,2345GB', 1.2345],
    ['四位整数逗号小数', '剩余1234,567GB', 1234.567],
    ['欧式分组', '剩余1.234,5GB', 1234.5],
    ['多组千分位', '剩余1,234,567GB', 1234567],
    ['全角数字单位', '剩余流量３．５ＧＢ', 3.5],
    ['全角逗号', '剩余流量１，５ＧＢ', 1.5],
    ['不换行空格', '剩余流量3\u00a0GB', 3],
    ['零值', '剩余流量0GB', 0],
    ['零值带为', '剩余流量为0GB', 0],
    ['运营商签名', '【中国移动】您本月通用流量剩余3GB', 3],
    ['礼貌短信尾部', '尊敬的客户，您的通用流量剩余3GB，请及时使用。', 3],
    ['温馨提示', '温馨提示：您本月剩余通用流量3GB', 3],
    ['不清零说明', '流量不清零，剩余通用流量3GB', 3],
    ['流量余额字段', '流量余额：3GB', 3],
    ['流量可用余额字段', '流量可用余额：3GB', 3],
    ['账户流量余额字段', '账户流量余额3GB', 3],
    ['流量不足提醒', '流量不足提醒：通用流量剩余2GB', 2],
    ['还有字段', '还有3GB通用流量', 3],
    ['查询结果', '您查询的本月通用流量剩余为3GB', 3],
    ['文末查询提示', '您本月通用流量剩余3GB，回复CXLL查询详情', 3],
    ['仍有', '通用流量仍有3GB', 3],
    ['还余', '通用流量还余3GB', 3],
    ['仅余', '通用流量仅余3GB', 3],
    ['可使用', '通用流量尚可使用3GB', 3],
    ['未使用', '通用流量未使用3GB', 3],
    ['剩余共计', '剩余通用流量共计3GB', 3],
    ['剩余总共为', '剩余通用流量总共为3GB', 3],
    ['剩余多级通用', '剩余全国普通流量共有3GB', 3],
    ['前导点小数', '剩余 .5GB', 0.5],
    ['中性括号说明', '剩余流量3GB（具体以实际为准）', 3],
  ];
  for (const [label, text, expected] of cases) check(label, text, expected);
});

test('已用、剩余、总量：中文与基本一致性', () => {
  const cases = [
    ['三项齐全', '已用流量2GB，剩余流量8GB，总流量10GB', 8],
    ['倒序三项', '总流量：10GB，已用：2.5GB，剩余：7.5GB', 7.5],
    ['总量已用', '总流量10GB，已用2GB', 8],
    ['已用总量', '已用2GB，总量10GB', 8],
    ['已用斜杠总量', '已用2GB/总量10GB', 8],
    ['斜杠带冒号', '已用：1.5 GB / 总量：5 GB', 3.5],
    ['三项显式剩余', '总流量10GB，已用2GB，剩余8GB', 8],
    ['通用总量和已用', '通用流量10GB，已用2GB', 8],
    ['通用剩余和总量', '通用流量5GB，剩余4GB', 4],
    ['通用总量和剩余', '通用流量5GB，剩余4GB', 4],
    ['通用已用和总量', '通用已用1GB，通用总量5GB', 4],
    ['通用总量词和已用', '通用流量总量5GB，已用1GB', 4],
    ['国内通用', '国内通用流量5GB，已用2GB', 3],
    ['全国流量', '全国流量5GB，已用2GB', 3],
    ['套餐总流量', '套餐总流量5GB，已用1GB', 4],
    ['套餐总量已使用', '套餐总量：5GB，已使用：1GB', 4],
    ['已使用', '已使用1.5GB，总量5GB', 3.5],
    ['总共有', '本月已用1GB，总共有5GB', 4],
    ['套餐包含', '已用流量1GB，套餐包含5GB', 4],
    ['套餐内共有', '套餐内共有5GB，已用1GB', 4],
    ['已用总流量', '已用1GB，总流量5GB', 4],
    ['已用斜杠总流量', '已用1GB/总流量5GB', 4],
    ['三组斜杠分隔', '总流量5GB / 已用1GB / 剩余4GB', 4],
    ['三组斜杠无空格', '总流量5GB/已用1GB/剩余4GB', 4],
    ['裸流量字段', '流量：5GB，已用：1.5GB', 3.5],
    ['裸数据字段', '数据：5GB，已用1GB', 4],
    ['套餐前缀', '套餐5GB，已用1.5GB', 3.5],
    ['已用零', '已用0GB，总流量5GB', 5],
    ['已用等于总', '已用5GB，总流量5GB', 0],
    ['套餐尾部', '5GB套餐，已用1.5GB', 3.5],
    ['套餐内包含', '套餐内包含5GB，已用1GB', 4],
    ['三项小数', '总流量5GB，已用1.5GB，剩余3.5GB', 3.5],
    ['剩余和已用无总', '剩余3GB，已用1GB', 3],
    ['英文括号分隔', '通用流量（5GB），已用（1GB），定向（5GB）', 4],
    ['括号已用', '通用流量5GB（已用1GB）', 4],
    ['括号通用剩余', '通用流量剩余（3GB）', 3],
    ['括号通用尾部', '剩余通用流量（3GB）', 3],
    ['括号总字段', 'Total data (5GB), used (1.5GB)', 3.5],
    ['用了', '通用流量用了1GB，总流量5GB', 4],
    ['用去', '通用流量用去1GB，总流量5GB', 4],
    ['一共', '一共5GB，已用1GB', 4],
    ['一共有', '一共有5GB，已用1GB', 4],
    ['总数', '通用流量总数5GB，已用1GB', 4],
    ['配额', '通用流量配额5GB，已用1GB', 4],
    ['额度', '通用流量额度5GB，已用1GB', 4],
    ['包内', '包内流量5GB，已用1GB', 4],
    ['套内', '套内流量5GB，已用1GB', 4],
    ['通用流量共', '通用流量共3GB，已用1GB', 2],
    ['使用情况表头', '流量使用情况：通用剩余3GB', 3],
    ['使用情况如下', '您的流量使用情况如下：已用1GB，剩余3GB', 3],
    ['使用详情表头', '流量使用详情：通用流量5GB，已用1GB', 4],
    ['紧凑英文逗号', 'Total: 5GB,1.5GB used', 3.5],
    ['紧凑英文逗号小数', 'Total: 5GB,.5GB used', 4.5],
  ];
  for (const [label, text, expected] of cases) check(label, text, expected);
});

test('英文句式：剩余、已用、总量和 allowance', () => {
  const cases = [
    ['基本后置', 'You have 4.2 GB of data remaining.', 4.2],
    ['冒号剩余', 'Data remaining: 4.2GB', 4.2],
    ['剩余数据前置', 'Remaining data 1.5TB', 1536],
    ['remains', '4.2 GB remains', 4.2],
    ['Available', 'Available data: 512 MB', 0.5],
    ['Unused allowance', 'Unused allowance: 3GB', 3],
    ['Data left', 'Data left: 2GB', 2],
    ['Only left', 'Only 1.5 G left', 1.5],
    ['Total data remaining', 'Total data remaining: 4.2GB', 4.2],
    ['Total data left', 'Total data left: 4.2GB', 4.2],
    ['Total remaining', 'Total remaining 4.2GB', 4.2],
    ['Total balance', 'Total data balance: 3GB', 3],
    ['Balance of data', 'Balance of data: 3GB', 3],
    ['Data balance', 'Data balance: 2.5GB', 2.5],
    ['总分号', 'Total: 5GB; Used: 1.5GB', 3.5],
    ['斜杠总量已用', 'Used: 1.5GB / Total: 5GB', 3.5],
    ['of your plan', 'Used 1.5GB of your 5GB plan.', 3.5],
    ['left on plan', 'You have 1.5GB left on your 5GB plan.', 1.5],
    ['plan includes', 'Your plan includes 5GB, used 1.5GB.', 3.5],
    ['逗号总量', '5GB total, 1.5GB used', 3.5],
    ['斜杠总量', '5GB total / 1.5GB used', 3.5],
    ['斜杠已用总量', '1.5GB used / 5GB total', 3.5],
    ['Total usage', 'Total usage: 1.5GB, remaining: 3.5GB', 3.5],
    ['Usage Allowance', 'Usage: 1.5GB, Allowance: 5GB', 3.5],
    ['Usage allowance', 'Usage allowance: 5GB, used: 1.5GB', 3.5],
    ['Data allowance', 'Data allowance: 5GB, data usage: 1.5GB', 3.5],
    ['plan 尾部', '5GB plan, 1.5GB used', 3.5],
    ['monthly plan', '5GB monthly plan, 1.5GB used', 3.5],
    ['General data 总量', 'General data 5GB, used 1.5GB', 3.5],
    ['General data 剩余', 'General data remaining: 3GB', 3],
    ['General data 后置', 'General data 5GB remaining', 5],
    ['data left and used', 'You have 4.2 GB of data left, 0.8GB used', 4.2],
    ['Remaining quota', 'Remaining quota: 2GB', 2],
    ['Total usage 三项', 'Total usage: 2GB, Total: 5GB, remaining: 3GB', 3],
    ['Data used of', 'Data used 2GB of 5GB', 3],
    ['You have used', 'You have used 1.5 GB of your 5 GB plan.', 3.5],
    ['of 5GB remaining', '3GB of 5GB remaining', 3],
    ['of 5GB used', '1GB of 5GB used', 4],
    ['out of allowance', '1.5GB used out of your 5GB allowance', 3.5],
    ['remaining out of', 'You have 1.5GB remaining out of 5GB.', 1.5],
    ['slash remaining', '1GB / 5GB remaining', 1],
    ['slash used', '3GB / 5GB used', 2],
    ['Used slash total', 'Used 1GB / 4GB', 3],
    ['total with used', '5GB total with 1.5GB used', 3.5],
    ['still have', 'You still have 2GB left', 2],
    ['句号分句', 'Data remaining: 3GB. Total: 5GB. Used: 2GB.', 3],
    ['表头剩余总量', 'Total/Remaining: 5GB/3.5GB', 3.5],
    ['表头已用总量', 'Used/Total: 1.5GB/5GB', 3.5],
    ['表头用量额度', 'Usage/Allowance: 1.5GB/5GB', 3.5],
    ['表头总量已用', 'Total/Used: 5GB/1.5GB', 3.5],
    ['三字段逗号', '5GB total, 3.5GB remaining, 1.5GB used', 3.5],
    ['裸 Data 字段', 'Data: 5GB, Used: 1.5GB', 3.5],
    ['裸 Plan 字段', 'Plan: 5GB, used 1GB', 4],
    ['Total data 字段', 'Total data 5GB, used 1.5GB', 3.5],
    ['Data total 字段', 'Data total 5GB, used 1.5GB', 3.5],
    ['Generic data 总量', 'General data 5GB (used 1.5GB)', 3.5],
    ['Generic data 括号', 'General data (used 1GB, remaining 4GB)', 4],
    ['General data 双语尾', 'You have 4.2GB data left, 0.8GB used', 4.2],
    ['English parentheses', 'General data 5GB (used 1.5GB)', 3.5],
    ['Data balance 后带 used', 'Data balance: 2GB, Used: 1GB', 2],
    ['Out of 5GB', 'Out of 5GB, 2GB remaining', 2],
    ['Out of used', 'Out of 5GB, 2GB left, 3GB used', 2],
    ['Out of plan', 'Out of your 5GB plan, 2GB remains', 2],
    ['Of used', 'Of 5GB, 2GB used', 3],
    ['From used', 'From 5GB, 1.5GB used', 3.5],
    ['Total allowance remaining', 'Total allowance remaining: 3GB', 3],
    ['Remaining total allowance', 'Remaining total allowance: 3GB', 3],
    ['Total remaining allowance', 'Total remaining allowance: 3GB', 3],
    ['Total data allowance remaining', 'Total data allowance remaining: 3GB', 3],
    ['5GB package', '5GB package, used 1GB', 4],
    ['5GB bundle', '5GB data bundle, used 1GB', 4],
    ['Package field', 'Package: 5GB, used 1GB', 4],
    ['Bundle field', 'Bundle: 5GB, used 1GB', 4],
    ['Monthly data', 'Monthly data: 5GB, used 1GB', 4],
    ['Data cap', 'Data cap: 5GB, used 1GB', 4],
    ['Total spent', 'Total spent: 1GB, Total: 5GB', 4],
    ['Total consumed', 'Total consumed: 1GB, Total: 5GB', 4],
    ['remaining in plan', 'You have 3GB remaining in your 5GB plan', 3],
    ['Usage details', 'Usage details: Total 5GB, used 1.5GB', 3.5],
    ['Usage summary', 'Data usage summary: remaining 3GB', 3],
    ['Usage overview', 'Data usage overview: 5GB used, 3GB remaining', 3],
  ];
  for (const [label, text, expected] of cases) check(label, text, expected);
});

test('英文逗号小数和二进制单位', () => {
  const cases = [
    ['逗号小数', '1,5 GB left', 1.5],
    ['千分位 MB', '1,024.5 MB left', 1024.5 / 1024],
    ['KB', '500 KB left', 500 / 1048576],
    ['零值', '0GB remaining', 0],
    ['已用零', 'Total: 5GB, Used: 0GB', 5],
    ['小数余量', 'You have 0.125 GB remaining', 0.125],
    ['TB', 'You have 0.25TB left', 256],
    ['单字单位', 'You have 2G left', 2],
    ['KB 小数', '0.5 KB remains', 0.5 / 1048576],
    ['前导点 GB', 'You have .5GB left', 0.5],
    ['前导点 MB', 'Remaining: .25 GB', 0.25],
    ['前导点 已用', 'Total: 5GB, .5GB used', 4.5],
  ];
  for (const [label, text, expected] of cases) check(label, text, expected);
});

test('定向流量隔离：只取明确的通用流量', () => {
  const cases = [
    ['中文分开', '通用流量剩余3GB，定向流量剩余5GB', 3],
    ['反向分开', '定向流量剩余5GB，通用流量剩余3GB', 3],
    ['括号定向', '剩余通用流量3GB（定向流量5GB）', 3],
    ['括号定向剩余', '通用剩余3GB（定向剩余5GB）', 3],
    ['斜杠分开', '通用流量剩余3GB/定向流量剩余5GB', 3],
    ['斜杠反向', '定向流量剩余5GB / 通用剩余3GB', 3],
    ['括号通用提取', '定向5GB（通用剩余3GB）', 3],
    ['括号反向继承', '剩余（定向5GB，通用3GB）', 3],
    ['括号斜杠反向继承', '剩余（定向5GB/通用3GB）', 3],
    ['括号已用继承', '已用（定向1GB，通用2GB），通用总量5GB', 3],
    ['英文括号继承', 'General data (General 3GB, Social 2GB) remaining', 3],
    ['剩余后标通用', '剩余3GB（通用）', 3],
    ['不含定向', '通用剩余4GB（不含定向）', 4],
    ['非定向', '非定向流量剩余3GB', 3],
    ['非定向完整', '非定向流量剩余3GB，定向流量剩余5GB', 3],
    ['非定向英文', 'Non-targeted data remaining 3GB, targeted data remaining 5GB', 3],
    ['定向不共享', '通用剩余3GB，定向流量不共享', 3],
    ['定向已用无总量', '通用剩余3GB，定向已用1GB', 3],
    ['定向额外赠送', '通用剩余3GB，额外赠送定向5GB', 3],
    ['另有定向', '通用剩余3GB，另有5GB定向流量', 3],
    ['另有定向分词', '通用剩余3GB，另有5GB定向流量', 3],
    ['总流量和通用剩余', '总流量8GB，通用剩余3GB，定向剩余5GB', 3],
    ['总混合总', '总流量8GB，通用剩余3GB，定向剩余5GB', 3],
    ['总计在末尾', '通用流量剩余3GB，定向流量剩余5GB，总计8GB', 3],
    ['混合总量括号', '总流量10GB（含定向5GB），通用剩余4GB', 4],
    ['通用总量已用定向', '通用流量10GB，已用2GB；定向流量10GB，已用1GB', 8],
    ['通用已用定向已用', '本月通用流量5GB，已用1GB；定向流量10GB，已用2GB', 4],
    ['定向后通用', '定向剩余5GB，通用已用1GB，通用总量6GB', 5],
    ['定向在前通用总量', '定向5GB，通用总量10GB，已用2GB', 8],
    ['总混合显式通用总量', '总流量15GB，通用10GB，定向5GB，通用已用2GB', 8],
    ['总混合括号显式通用', '总流量15GB（通用10GB，定向5GB），通用已用2GB', 8],
    ['其中混合', '总流量15GB（其中通用10GB、定向5GB），通用已用2GB', 8],
    ['无定向总量', '通用10GB，已用2GB，定向5GB', 8],
    ['定向在前无总量', '定向流量5GB，通用剩余3GB', 3],
    ['外区数据本地英文', 'Local data remaining 5GB, general data remaining 3GB', 3],
    ['标题混合', '通用和定向流量查询结果：通用剩余3GB，定向剩余5GB', 3],
    ['标题斜杠', '通用/定向：通用剩余3GB', 3],
    ['括号内通用', '剩余流量（3GB通用），定向5GB', 3],
    ['定向额外英文', 'General data remaining 3GB. Targeted data remaining 5GB.', 3],
    ['英文 general 与 social', 'Social data remaining 5GB. General data remaining 3GB.', 3],
    ['总流量通用目录', '通用和定向总量：通用流量10GB，已用2GB；定向5GB', 8],
    ['不相关定向提示', '通用剩余3GB，定向流量不共享', 3],
    ['不相关定向已用', '通用剩余3GB，定向已用1GB', 3],
    ['额外定向不共享', '通用剩余3GB；定向剩余5GB（不可共享）', 3],
    ['非定向带定向', '非定向流量剩余3GB，定向流量剩余5GB', 3],
  ];
  for (const [label, text, expected] of cases) check(label, text, expected);
});

test('自定义 anchor：字面匹配、紧跟数值单位、逗号小数和非拉丁文字', () => {
  const cases = [
    ['阿拉伯语', 'باقي 2,5GB', 2.5, { anchor: 'باقي' }],
    ['阿拉伯语冒号', 'باقي: 3GB', 3, { anchor: 'باقي' }],
    ['阿拉伯语无空格', 'باقي2GB', 2, { anchor: 'باقي' }],
    ['阿拉伯语小数', 'باقي 0,125GB', 0.125, { anchor: 'باقي' }],
    ['阿拉伯语欧式小数', 'باقي 1.234,5GB', 1234.5, { anchor: 'باقي' }],
    ['天城文', 'शेष 2.25GB', 2.25, { anchor: 'शेष' }],
    ['西里尔文', 'Остаток 1,5GB', 1.5, { anchor: 'Остаток' }],
    ['日文', '残り 3.5GB', 3.5, { anchor: '残り' }],
    ['带括号关键字', '残量(GB): 1.25GB', 1.25, { anchor: '残量(GB)' }],
    ['法语', 'Solde restant: 3,2 GB', 3.2, { anchor: 'Solde restant' }],
    ['小写匹配', 'solde 2GB', 2, { anchor: 'Solde' }],
    ['加号字面量', 'a+b=1.5GB', 1.5, { anchor: 'a+b' }],
    ['点星字面量', 'foo.* 2GB', 2, { anchor: 'foo.*' }],
    ['重复空格关键字', 'A B 2GB', 2, { anchor: 'A  B' }],
    ['remaining 关键字', 'remaining: 3GB', 3, { anchor: 'remaining' }],
    ['Total remaining', 'Total remaining: 3GB', 3, { anchor: 'remaining' }],
    ['left 关键字', 'left: 3GB', 3, { anchor: 'left' }],
    ['Total left', 'Total left: 3GB', 3, { anchor: 'left' }],
    ['当前剩余', '当前剩余 3GB', 3, { anchor: '剩余' }],
    ['总共剩余', '总共剩余 3GB', 3, { anchor: '剩余' }],
    ['总剩余', '总剩余 3GB', 3, { anchor: '剩余' }],
    ['data balance', 'data balance: 2.5GB', 2.5, { anchor: 'data balance' }],
    ['Total data balance', 'Total data balance: 3GB', 3, { anchor: 'data balance' }],
    ['data balance 已用尾部', 'Total data balance: 3GB, used 1GB', 3, { anchor: 'data balance' }],
    ['通用剩余关键字', '通用剩余 3GB，定向剩余 5GB', 3, { anchor: '通用剩余' }],
    ['Bonus 与后置 remaining', 'Bonus: 1.5GB remaining', 1.5, { anchor: 'Bonus' }],
    ['Bonus 与总量', 'Bonus: 1.5GB remaining of 5GB total', 1.5, { anchor: 'Bonus' }],
    ['Bonus 与已用总量', 'باقي 2GB，已用1GB，总量3GB', 2, { anchor: 'باقي' }],
    ['全角关键字', 'Ｂｏｎｕｓ： 2GB', 2, { anchor: 'Bonus' }],
    ['阿拉伯语逗号', 'باقي، 2,5GB', 2.5, { anchor: 'باقي' }],
    ['英文逗号', 'Bonus, 1.5GB', 1.5, { anchor: 'Bonus' }],
    ['中文分号', 'Solde；2GB', 2, { anchor: 'Solde' }],
    ['中文逗号', 'remaining，3GB', 3, { anchor: 'remaining' }],
  ];
  for (const [label, text, expected, options] of cases) check(label, text, expected, options);
});

test('仅已用值配合可靠 totalGB 回退，以及显式总量优先', () => {
  const cases = [
    ['已用英文', 'Used: 1.5GB', 3.5, { totalGB: 5 }],
    ['已用中文', '已用:1GB', 4.5, { totalGB: 5.5 }],
    ['已使用中文', '您已使用4GB', 6, { totalGB: 10 }],
    ['used 小写', 'used 2GB', 8, { totalGB: 10 }],
    ['小数总量', '已用2GB', 8.5, { totalGB: 10.5 }],
    ['零已用', 'Used: 0GB', 5, { totalGB: 5 }],
    ['MB 已用小计', '已用1MB', 1 - 1 / 1024, { totalGB: 1 }],
    ['显式总量优先', '总流量5GB，已用1GB', 4, { totalGB: 10 }],
    ['显式总量优先二', 'Total: 12GB, Used: 2GB', 10, { totalGB: 10 }],
    ['显式剩余忽略回退', '剩余3GB', 3, { totalGB: 10 }],
    ['默认空选项', '剩余1GB', 1, {}],
  ];
  for (const [label, text, expected, options] of cases) check(label, text, expected, options);
});

test('应拒绝：验证码、营销、余额、失败指令和查询菜单', () => {
  const invalid = [
    ['验证码中文', '验证码 123456，剩余流量3GB'],
    ['验证码混排', '验证码123456，请勿泄露。您剩余通用流量3GB'],
    ['OTP', 'OTP 123456. Data remaining 3GB'],
    ['verification code', 'Your verification code is 123456. You have 3GB left.'],
    ['动态密码', '动态密码:1234，剩余流量3GB'],
    ['确认码', '确认码 123456 剩余3GB'],
    ['密码', '密码 abc，剩余3GB'],
    ['数字加 code', 'Your 123456 is your verification code. Data remaining 3GB'],
    ['不要泄露 code', 'Never share your code. Data remaining 3GB'],
    ['话费余额元', '话费余额50元，通用流量剩余3GB'],
    ['余额GB', '余额 2GB'],
    ['账户余额', '账户余额2GB，通用剩余3GB'],
    ['余额不足', '余额不足，剩余3GB'],
    ['金额', '剩余金额3GB'],
    ['英文余额', 'Balance: 3GB'],
    ['英文信用', 'Credit: 3GB'],
    ['英文余额混合', 'Balance of your data: 3GB, balance $5'],
    ['Data balance 夹余额', 'Data balance: 5GB, balance $10'],
    ['套餐费已扣', '套餐费已扣10元，通用剩余3GB'],
    ['月费', '月费5元，通用剩余3GB'],
    ['服务费英文', 'Service fee $2, data remaining 3GB'],
    ['已付款英文', 'You have 3GB left, paid $5'],
    ['价格元', '通用剩余3GB，价格10元'],
    ['价格英镑', 'General data 3GB, price £5'],
    ['话费', '话费10元，通用剩余3GB'],
    ['优惠领取', '限时优惠：通用流量剩余3GB，点击领取'],
    ['中文营销', '【中国移动】订购10GB流量包送视频会员，回复TD退订'],
    ['免费领取', '免费领取10GB通用流量，剩余3GB'],
    ['充送', '充100送20GB通用流量，剩余5GB'],
    ['促销活动', '促销活动剩余3GB'],
    ['兑换', '兑换5GB流量，剩余3GB'],
    ['中奖', '中奖通知：通用剩余3GB'],
    ['红包', '签到领红包，通用剩余3GB'],
    ['回复TD', '回复TD，剩余3GB'],
    ['回T退订', '回T退订，剩余3GB'],
    ['URL', 'www.example.test 剩余流量3GB'],
    ['HTTP URL', 'https://example.test 剩余流量3GB'],
    ['英文优惠', 'Special offer: 5GB data remaining, buy now'],
    ['英文退订', 'Reply STOP to opt out. Data left: 3GB'],
    ['英文促销', 'SALE! Data left 3GB'],
    ['英文保存', 'Save 20%: data remaining 3GB'],
    ['英文恭喜', 'Congratulations! Data left 3GB'],
    ['英文促销价格', 'New promotional plan: data remaining 3GB'],
    ['英文兑换', 'Redeem points for data. Remaining data 3GB'],
    ['英文免费', 'FREE data! Remaining data 3GB'],
    ['指令错误', '指令错误，请回复108查询流量。剩余3GB'],
    ['查询失败', '查询失败，请稍后再试。通用流量剩余3GB'],
    ['系统繁忙', '系统繁忙，请稍后重试'],
    ['系统重试', '请稍后重试，剩余3GB'],
    ['系统超时', '系统超时，剩余3GB'],
    ['未激活', 'SIM卡未激活，剩余3GB'],
    ['无法查询', '无法查询流量，剩余3GB'],
    ['异常', '流量异常，已用2GB，总量5GB'],
    ['Invalid', 'Invalid command. You have 3GB left.'],
    ['Service error', 'Service error. Data remaining 3GB. Please try again.'],
    ['不支持', '不支持该指令，通用剩余3GB'],
    ['查询指令', '流量查询指令：CXLL。通用剩余3GB'],
    ['英文指令错误', 'Unknown command. Data remaining 3GB'],
    ['回复查流量', '回复108查询通用流量'],
    ['发送短信', '发送短信CXLL到10086查询流量'],
    ['Reply DATA', 'Reply DATA to 12345 for remaining data'],
    ['Reply HELP', 'Reply HELP. Remaining data 3GB'],
    ['回复帮助', '回复帮助查询流量'],
    ['指令在结果前', '回复108查询流量。通用剩余3GB'],
    ['短信指令结果前', '发送短信CXLL到10086查询流量，通用剩余3GB'],
    ['回复前置于逗号', '回复CXLL查询详情，通用剩余3GB'],
    ['查询菜单', '查询流量请回复108'],
  ];
  for (const [label, text] of invalid) reject(label, text);
});

test('应拒绝：定向、专属、时间和区域包', () => {
  const invalid = [
    ['定向', '定向流量剩余5GB'],
    ['专属', '专属流量剩余5GB'],
    ['视频', '视频流量剩余5GB'],
    ['音乐', '音乐流量剩余5GB'],
    ['游戏', '游戏流量剩余5GB'],
    ['社交', '社交流量剩余5GB'],
    ['夜间', '夜间流量剩余5GB'],
    ['闲时', '闲时流量剩余5GB'],
    ['省内', '省内流量剩余5GB'],
    ['非通用', '非通用流量剩余3GB'],
    ['通用夹定向', '剩余3GB（定向）'],
    ['通用总量未标剩余', '通用流量10GB，定向流量剩余5GB'],
    ['总混合仅通用已用', '定向5GB，总流量10GB，通用已用1GB'],
    ['混合括号已用', '总流量10GB（含定向5GB），通用已用1GB'],
    ['定向重复剩余', '通用剩余3GB，定向剩余5GB，定向剩余4GB'],
    ['定向三者不一致', '定向流量5GB，已用2GB，剩余4GB，通用剩余3GB'],
    ['定向已用超总量', '定向流量10GB，已用12GB，通用剩余3GB'],
    ['通用重复剩余', '通用剩余3GB，定向剩余5GB，通用剩余4GB'],
    ['两类同句', '通用与定向总剩余3GB'],
    ['总剩余含通用定向', '总剩余8GB（通用3GB，定向5GB）'],
    ['总剩余和通用', '总剩余8GB，通用剩余3GB'],
    ['总流量混合已用', '通用流量5GB，定向5GB，已用1GB'],
    ['定向排在已用前', '通用10GB，定向5GB，已用2GB'],
    ['定向标题仅定向', '通用和定向：定向剩余3GB'],
    ['英文定向', 'Targeted data remaining 5GB'],
    ['英文社交', 'Social data remaining 5GB'],
    ['英文专属视频', 'Exclusive video data left 5GB'],
    ['英文本地', 'Local data remaining 5GB'],
    ['英文新闻', 'News data remaining 5GB'],
    ['英文音乐应用', 'Spotify data remaining 5GB'],
    ['英文零费率社交', 'Zero-rated social data remains 3GB'],
    ['英文定向总量', 'Total data 10GB, targeted data remaining 5GB'],
    ['英文定向 bonus', 'Exclusive bonus 5GB', 'anchor', { anchor: 'Bonus' }],
    ['英文 local 混合仅定向', 'Local data remaining 5GB, targeted data remaining 3GB'],
    ['通用总量含定向', '通用流量10GB，定向流量剩余5GB'],
  ];
  for (const [label, text, , options] of invalid) reject(label, text, options);
});

test('应拒绝：歧义、范围、速率、重复字段和不一致', () => {
  const invalid = [
    ['空字符串', ''],
    ['空白', ' \n\t '],
    ['null', null],
    ['数字', 42],
    ['对象', {}],
    ['无数值', '剩余流量'],
    ['仅总量', '总流量5GB'],
    ['仅总量英文', 'Total: 5GB'],
    ['仅通用总量', '通用流量10GB'],
    ['裸流量总量', '流量5GB'],
    ['缺单位', '剩余流量3.5'],
    ['未知单位 B', '剩余流量100B'],
    ['GiB', '剩余流量1GiB'],
    ['单位尾缀', '剩余流量1GBx'],
    ['双小数点', '剩余流量1.2.3GB'],
    ['负值', '剩余流量-3GB'],
    ['负值空格', '剩余流量 - 3GB'],
    ['正号', '剩余流量+3GB'],
    ['百分号', '剩余流量3GB%'],
    ['速率斜杠秒', '剩余流量3GB/s'],
    ['速率每秒', '剩余流量3GB每秒'],
    ['速率每日元', '剩余流量3GB每日'],
    ['速率包月', '剩余流量3GB/月'],
    ['速率每月', '剩余流量3GB每月'],
    ['速率英文月', '剩余3GB per month'],
    ['速率英文a month', '剩余3GB a month'],
    ['近似约', '剩余流量约3GB'],
    ['近似大约', '剩余流量大约3GB'],
    ['近似近', '剩余流量近3GB'],
    ['近似接近', '剩余流量接近3GB'],
    ['近似英文 approx.', 'approx. 3GB remaining'],
    ['近似英文 approximately', 'approximately 3GB left'],
    ['近似英文 about', 'You have about 3GB left'],
    ['下限不足', '剩余流量不足3GB'],
    ['下限低于', '剩余流量低于3GB'],
    ['下限至少', '剩余流量至少3GB'],
    ['上限至多', '剩余流量至多3GB'],
    ['大于符号', '剩余流量>3GB'],
    ['小于符号', '剩余流量<3GB'],
    ['以上', '剩余流量3GB以上'],
    ['以下', '剩余流量3GB以下'],
    ['左右', '剩余流量3GB左右'],
    ['后置加号', '剩余流量3GB+'],
    ['括号约', '剩余流量3GB（约）'],
    ['英文后置近似', '剩余3GB approximately'],
    ['带单位区间', '剩余流量3GB至5GB'],
    ['无单位区间', '剩余流量3至5GB'],
    ['中文到区间', '剩余流量3到5GB'],
    ['英文区间', 'You have 3GB to 5GB remaining'],
    ['英文区间短横', 'You have 3-5GB left'],
    ['英文under', 'You have under 3GB left'],
    ['英文at least', 'You have at least 3GB left'],
    ['英文up to', 'You have up to 5GB left'],
    ['仅已用无总量', 'Used: 1.5GB'],
    ['已用无总量', '已用2GB'],
    ['用量无总量', '用量2GB'],
    ['重复剩余', '剩余流量3GB，剩余流量4GB'],
    ['重复已用', '已用1GB，已用2GB，总量5GB'],
    ['重复总量', '总流量5GB，总量6GB，已用1GB'],
    ['三者不一致', '已用2GB，剩余8GB，总流量5GB'],
    ['三者不一致二', '已用1GB，剩余4GB，总流量6GB'],
    ['小幅不一致', '剩余5GB，已用1MB，总流量5GB'],
    ['英文不一致', 'Used: 1GB, Remaining: 4GB, Total: 6GB'],
    ['剩余大于总', '剩余6GB，总量5GB'],
    ['已用大于总', '已用6GB，总量5GB'],
    ['总量为零', '剩余0GB，总流量0GB'],
    ['英文总量为零', 'Total: 0GB, Used: 0GB'],
    ['多组另有通用', '通用剩余3GB，另有5GB通用流量'],
    ['多组赠送通用', '通用剩余3GB，赠送5GB通用流量'],
    ['多组其他', '通用剩余3GB，其他5GB'],
    ['多组另有裸数', '通用剩余3GB，另有5GB'],
    ['多组英文另加', 'General data 3GB remaining, plus another 5GB'],
    ['多组无字段', '通用流量剩余3GB，5GB'],
    ['两数量无字段', '5GB, 1.5GB used'],
    ['两数量中文无字段', '5GB，已用1.5GB'],
    ['数量无数', '剩余很多通用流量'],
    ['相邻数字', '剩余流量1 2GB'],
    ['连续标点数字', '剩余流量1..2GB'],
    ['逗号前导数字', '剩余,5GB'],
    ['全角逗号前导数字', '剩余，5GB'],
    ['含糊斜杠', '3GB / 5GB'],
    ['含糊斜杠总', '3GB / 5GB total'],
    ['含糊of总', '3GB of 5GB total'],
    ['斜杠第二项有remaining', '3GB / remaining 5GB'],
    ['of第二项有remaining', '3GB of remaining 5GB'],
    ['斜杠第二项有total', '3GB / total 5GB'],
    ['total在前单项', 'Total 5GB / 3GB'],
    ['括号缺失', '剩余（3GB'],
    ['括号多余', '剩余3GB）'],
    ['只有标点', '。。。。'],
    ['只有数字', '3.5'],
    ['否定没有剩余', '没有剩余流量，已用5GB，总量5GB'],
    ['否定暂无', '暂无剩余通用流量'],
    ['否定用完', '通用流量已用完'],
    ['否定英文', 'No data remaining, used 1GB of 5GB'],
    ['否定out of data', 'Out of data'],
    ['否定用尽', '流量已用尽，通用剩余0GB'],
    ['否定无剩余', '无剩余流量'],
  ];
  for (const [label, text] of invalid) reject(label, text);
});

test('totalGB 参数与混入定向总量时的回退保护', () => {
  const invalid = [
    ['总量为零', 'Used 2GB', { totalGB: 0 }],
    ['总量为负', 'Used 2GB', { totalGB: -1 }],
    ['总量 NaN', 'Used 2GB', { totalGB: NaN }],
    ['总量 Infinity', 'Used 2GB', { totalGB: Infinity }],
    ['总量字符串', 'Used 2GB', { totalGB: '10' }],
    ['已用大于回退总量', 'Used 12GB', { totalGB: 10 }],
    ['混合总量阻止回退', '总流量10GB（含定向5GB），通用已用1GB', { totalGB: 10 }],
  ];
  for (const [label, text, options] of invalid) {
    reject(label, text, options, label === '混合总量阻止回退' ? undefined : /总量参数无效|流量数据不一致/);
  }
});

test('anchor 的拒绝情形和字面匹配', () => {
  const invalid = [
    ['重复关键字', 'باقي 2GB，باقي 3GB', { anchor: 'باقي' }],
    ['无单位', 'باقي 2 جيجابايت', { anchor: 'باقي' }],
    ['定向中的关键字', '定向باقي 3GB', { anchor: 'باقي' }],
    ['余额关键字', 'Balance: 2GB', { anchor: 'Balance' }],
    ['已用关键字', '已用 2GB', { anchor: '已用' }],
    ['总量关键字', '总量 2GB', { anchor: '总量' }],
    ['定向关键字', '定向剩余 2GB', { anchor: '定向剩余' }],
    ['通用关键字无剩余义', '通用 2GB', { anchor: '通用' }],
    ['后置关键字不紧跟数值', 'You have 2GB left', { anchor: 'left' }],
    ['词内匹配', 'leftover 3GB', { anchor: 'left' }],
    ['关键字未出现', 'Solde 3GB', { anchor: 'Solde restant' }],
    ['关键字与近似值', 'باقي about 3GB', { anchor: 'باقي' }],
    ['关键字与负值', 'باقي -3GB', { anchor: 'باقي' }],
    ['正则表达式不匹配字面', 'foo.* 2GB', { anchor: 'foo.+' }],
    ['非字符串关键字', '剩余3GB', { anchor: null }],
    ['数字关键字', '剩余3GB', { anchor: 1 }],
  ];
  for (const [label, text, options] of invalid) reject(label, text, options);
});

test('错误文案简短中文且不回显输入或关键字', () => {
  const shortInputs = [
    '流量',
    '剩余',
    '剩余流量',
    '流量信息有歧义',
    '未识别到明确的剩余流量',
    '无法可靠解析',
    '请检查输入',
    '请求未完成',
    '解析失败',
    '数据不足',
  ];
  for (const text of shortInputs) reject('短输入回显检查', text);
  reject('关键字回显检查', '剩余', { anchor: '剩余' });
  reject('关键字回显检查二', '流量', { anchor: '流量' });
});

test('每次调用独立且不修改输入和选项', () => {
  const text = '通用流量剩余3GB，定向流量剩余5GB';
  const options = Object.freeze({ anchor: '', totalGB: null });
  const first = parseUsage(text, options);
  const second = parseUsage(text, options);
  assert.deepEqual(first, { remainingGB: 3 });
  assert.deepEqual(second, { remainingGB: 3 });
  assert.notEqual(first, second);
  first.remainingGB = 99;
  assert.equal(parseUsage(text, options).remainingGB, 3);
  assert.deepEqual(options, { anchor: '', totalGB: null });
  assert.equal(parseUsage('باقي 2GB', { anchor: 'باقي' }).remainingGB, 2);
  assert.equal(parseUsage('remaining 3GB').remainingGB, 3);
  assert.equal(parseUsage('Used 2GB', { totalGB: 10 }).remainingGB, 8);
});
