import { BaseSequencer } from 'vitest/node'

/**
 * Run test files in deterministic path order instead of Vitest's size/duration order; numbered LocalNet suites share a dev-mode clock, so their file order is part of the fixture.
 */
export class PathOrderSequencer extends BaseSequencer {
  /**
   * Sort by module id.
   *
   * @param files The test files to order.
   * @returns The files sorted by module path.
   */
  sort(files) {
    return Promise.resolve([...files].sort((left, right) => left.moduleId.localeCompare(right.moduleId)))
  }
}
