import type { TestSpecification } from 'vitest/node'

export declare class PathOrderSequencer {
  sort(files: TestSpecification[]): Promise<TestSpecification[]>
}
