export function parseStations(text: string): string[];
export function fetchAll(stations: string[]): Promise<{ metar: { icaoId: string }[]; taf: { icaoId: string }[] }>;
