// SP Qianqianjie and the transcendent hero 5040301 share a name but have
// independent inventories. Keep the source rows available to decode old data.
export const isRetiredHero = tid => Number(tid) === 4040401;
export const isRetiredHeroReward = tid => isRetiredHero(tid) || Number(tid) === 24400404;

// Star gifts, challenge, wish draw, story and linked pack for version 58.
const retiredActivities = new Set([25064, 76025, 77051, 81024, 93050]);
export const isRetiredHeroActivity = tid => retiredActivities.has(Number(tid));
