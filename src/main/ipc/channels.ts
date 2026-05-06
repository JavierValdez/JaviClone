export const IPC_CHANNELS = {
  disksList: 'disks:list',
  imagesInspect: 'images:inspect',
  imagesCreate: 'images:create',
  imagesRestore: 'images:restore',
  clonesRunDirect: 'clones:runDirect',
  jobsGet: 'jobs:get',
  jobsList: 'jobs:list',
  jobsUpdated: 'jobs:updated',
  appElevateIfNeeded: 'app:elevateIfNeeded',
  dialogPickDirectory: 'dialog:pickDirectory',
  dialogPickImage: 'dialog:pickImage'
} as const
