declare const process: { cpuUsage(): { user: number; system: number } };

// For speed tests: the processor time of a task in milliseconds. Unlike the clock, it hardly grows when the computer is busy with other work.
export function cpuTimeOf(task: () => unknown): number {
  const used = () => process.cpuUsage().user + process.cpuUsage().system;
  const start = used();
  task();
  return (used() - start) / 1000;
}
