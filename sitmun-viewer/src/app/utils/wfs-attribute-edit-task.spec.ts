import type { AppCfg, AppTasks } from '@api/model/app-cfg';

import { hasWfsAttributeEditTask } from './wfs-attribute-edit-task';

describe('hasWfsAttributeEditTask', () => {
  const task = (control: string, typeId: number): AppTasks =>
    ({'ui-control': control, typeId} as AppTasks);
  const config = (...tasks: AppTasks[]): AppCfg => ({tasks} as AppCfg);

  it('requires the dedicated control and basic task type', () => {
    expect(hasWfsAttributeEditTask(config(task('sitmun.WFSEditAdvanced', 1)))).toBe(true);
    expect(hasWfsAttributeEditTask(config(task('sitmun.WFSEditAdvanced', 16)))).toBe(false);
    expect(hasWfsAttributeEditTask(config(task('sitna.WFSEdit', 1)))).toBe(false);
  });

  it('fails closed when config or its task list is missing', () => {
    expect(hasWfsAttributeEditTask(undefined)).toBe(false);
    expect(hasWfsAttributeEditTask({} as AppCfg)).toBe(false);
  });
});
