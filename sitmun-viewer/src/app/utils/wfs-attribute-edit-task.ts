import type { AppCfg, AppTasks } from '@api/model/app-cfg';

export const WFS_ATTRIBUTE_EDIT_TASK_CONTROL = 'sitmun.WFSEditAdvanced';
export const BASIC_TASK_TYPE_ID = 1;

export function hasWfsAttributeEditTask(config: AppCfg | null | undefined): boolean {
  return Array.isArray(config?.tasks) && config.tasks.some(isWfsAttributeEditTask);
}

function isWfsAttributeEditTask(task: AppTasks): boolean {
  return task?.['ui-control'] === WFS_ATTRIBUTE_EDIT_TASK_CONTROL &&
    task.typeId === BASIC_TASK_TYPE_ID;
}
