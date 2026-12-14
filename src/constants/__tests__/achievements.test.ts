import {
  ACHIEVEMENT_COUNT,
  ACHIEVEMENT_TOTAL_XP,
  ACHIEVEMENTS,
} from '../achievements';

describe('achievements catalog', () => {
  it('defines exactly 15 achievements totaling 3515 XP', () => {
    expect(ACHIEVEMENT_COUNT).toBe(15);
    expect(ACHIEVEMENTS).toHaveLength(15);
    expect(ACHIEVEMENT_TOTAL_XP).toBe(3515);
  });

  it('uses unique keys', () => {
    const keys = ACHIEVEMENTS.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
