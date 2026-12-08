export interface CrownEdition {
  id: string;
  name: string;
  tagline: string;
  version: string;
  arch: string;
  format: string;
  sizeBytes: number;
  sizeLabel: string;
  sha256Preview: string;
  releaseDate: string;
  recommended?: boolean;
  category: 'Workstation' | 'Server' | 'Minimal' | 'Specialized';
  channel?: 'stable' | 'beta' | 'alpha' | 'testing';
  isoUrl?: string;
  mirrorUrl?: string;
  sha256?: string;
  gpgFingerprint?: string;
  releaseUrl?: string;
  isLatest?: boolean;
}

export interface TargetDrive {
  id: string;
  name: string;
  vendor: string;
  devicePath: string;
  busProtocol: string;
  sizeBytes: number;
  sizeLabel: string;
  mountPoint: string;
  filesystem: string;
  serial: string;
  isSystemProtected?: boolean;
}

export type WizardStep = 'start' | 'select-os' | 'select-drive' | 'flash';

export type FlashStage =
  | 'downloading'
  | 'verifying-package'
  | 'flashing'
  | 'verifying-media'
  | 'completed'
  | 'cancelled';

export const CROWN_OS_EDITIONS: CrownEdition[] = [
  {
    id: 'crown-workstation',
    name: 'Crown OS Workstation',
    tagline:
      'Complete desktop operating system with Wayland compositor, hardware acceleration, and core productivity suite.',
    version: '26.12 LTS',
    arch: 'x86_64',
    format: 'Hybrid ISO (UEFI / BIOS)',
    sizeBytes: 2_576_980_377,
    sizeLabel: '2.40 GB',
    sha256Preview: '8f4c12d9...77a1e03b',
    releaseDate: 'Dec 2026',
    recommended: true,
    category: 'Workstation',
  },
  {
    id: 'crown-minimal',
    name: 'Crown OS Minimal',
    tagline:
      'Streamlined base image containing the Crown kernel, package manager, and essential networking utilities.',
    version: '26.12 LTS',
    arch: 'x86_64',
    format: 'Hybrid ISO (UEFI / BIOS)',
    sizeBytes: 933_232_640,
    sizeLabel: '890 MB',
    sha256Preview: '3b91a04e...d219c88f',
    releaseDate: 'Dec 2026',
    category: 'Minimal',
  },
  {
    id: 'crown-server',
    name: 'Crown OS Server',
    tagline:
      'Headless enterprise build tuned for container workloads, ZFS storage pools, and automated provisioning.',
    version: '26.12 LTS',
    arch: 'x86_64 / ARM64',
    format: 'Hybrid ISO (UEFI)',
    sizeBytes: 1_288_490_188,
    sizeLabel: '1.20 GB',
    sha256Preview: 'c4e029ab...9104f52d',
    releaseDate: 'Dec 2026',
    category: 'Server',
  },
  {
    id: 'crown-studio',
    name: 'Crown OS Studio',
    tagline:
      'Preconfigured low-latency kernel with PipeWire audio routing, GPU compute drivers, and creative toolchains.',
    version: '26.12',
    arch: 'x86_64',
    format: 'Hybrid ISO (UEFI)',
    sizeBytes: 3_865_470_566,
    sizeLabel: '3.60 GB',
    sha256Preview: '51d7f890...440a2b1c',
    releaseDate: 'Dec 2026',
    category: 'Specialized',
  },
  {
    id: 'crown-developer',
    name: 'Crown OS Developer Edition',
    tagline:
      'Immutable workstation profile preloaded with toolchains, container runtime, and kernel debugging symbols.',
    version: '26.12',
    arch: 'x86_64',
    format: 'Hybrid ISO (UEFI)',
    sizeBytes: 3_113_851_289,
    sizeLabel: '2.90 GB',
    sha256Preview: '992e14bc...0e77a3f1',
    releaseDate: 'Dec 2026',
    category: 'Workstation',
  },
];

export const MOCK_REMOVABLE_DRIVES: TargetDrive[] = [
  {
    id: 'drive-sandisk-64',
    name: 'SanDisk Extreme Pro USB 3.2',
    vendor: 'SanDisk',
    devicePath: '\\\\.\\PhysicalDrive2',
    busProtocol: 'USB 3.2 Gen 1',
    sizeBytes: 64_023_257_088,
    sizeLabel: '64.0 GB',
    mountPoint: 'E:\\',
    filesystem: 'exFAT',
    serial: '4C530001241019118204',
  },
  {
    id: 'drive-samsung-32',
    name: 'Samsung BAR Plus',
    vendor: 'Samsung',
    devicePath: '\\\\.\\PhysicalDrive3',
    busProtocol: 'USB 3.1',
    sizeBytes: 32_010_928_128,
    sizeLabel: '32.0 GB',
    mountPoint: 'F:\\',
    filesystem: 'FAT32',
    serial: '0375121090004812',
  },
  {
    id: 'drive-kingston-128',
    name: 'Kingston DataTraveler Max',
    vendor: 'Kingston',
    devicePath: '\\\\.\\PhysicalDrive4',
    busProtocol: 'USB 3.2 Gen 2',
    sizeBytes: 128_046_514_176,
    sizeLabel: '128.0 GB',
    mountPoint: 'Unallocated',
    filesystem: 'Unformatted',
    serial: 'E0D55EA5741BE890',
  },
];
