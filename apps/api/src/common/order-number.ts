/** Stores write '#1042', other platforms export '1042': both are the same order. */
export const sameOrder = (n: string) => {
  const bare = n.trim().replace(/^#/, '');
  return [bare, `#${bare}`];
};
