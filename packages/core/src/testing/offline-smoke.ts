export function summarizeFixtureValues(values: readonly number[]): {
  count: number;
  total: number;
} {
  return {
    count: values.length,
    total: values.reduce((total, value) => total + value, 0),
  };
}
