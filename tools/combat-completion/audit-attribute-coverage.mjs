import { registers, report } from './audit-registers.mjs';

const { attributes } = registers();
console.log({
  conversions: attributes.filter(a => a.exchange.length).length,
  scopes: new Set(attributes.map(a => a.effectRange)).size,
  unnamed: attributes.filter(a => !a.raw.des).map(a => a.attrId),
});
report();
