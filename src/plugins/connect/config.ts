export enum ConnectAuthStrategy {
  NONE = 'NONE',
}

export interface ConnectConfig {
  enabled: boolean;
  port: number;
  deviceName: string;
  discoverable: boolean;
}

export const defaultConnectConfig: ConnectConfig = {
  enabled: false,
  port: 26539,
  deviceName: '',
  discoverable: true,
};
