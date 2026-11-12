/* Reality Gap — sample files behind the "Try with sample files" button.
   Same text as tests/fixtures/gap/*.csv; tests/gap.test.mjs fails if the two drift.
   The trades file is on a UTC+3 wall clock, the alerts log is UTC. */

export const SAMPLE_ALERT_NAME = 'Trend Rider';

export const SAMPLE_TRADES_CSV = `Trade #,Type,Signal,Date/Time,Price USDT,Net P&L USDT
1,Entry long,Long,2026-10-05 10:00,100,
1,Exit long,Close,2026-10-05 13:00,112,120
2,Entry long,Long,2026-10-05 15:00,110,
2,Exit long,Close,2026-10-05 17:00,106,-40
3,Entry long,Long,2026-10-05 19:00,105,
3,Exit long,Close,2026-10-05 22:00,125,200
4,Entry long,Long,2026-10-06 09:00,120,
4,Exit long,Close,2026-10-06 12:00,128,80
5,Entry long,Long,2026-10-06 14:00,127,
5,Exit long,Close,2026-10-06 16:00,124,-30
6,Entry long,Long,2026-10-06 18:00,125,
6,Exit long,Close,2026-10-06 21:00,140,150
`;

export const SAMPLE_ALERTS_CSV = `Time,Name,Ticker,Description
2026-10-05 07:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-05 08:15:00,Other alert,ETHUSDT,price cross
2026-10-05 10:00:03,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-05 12:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-05 14:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 02:30:05,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 06:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 09:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 11:00:03,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 11:00:20,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 13:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 15:00:02,Trend Rider,BTCUSDT,"{""action"":""buy""}"
2026-10-06 18:00:02,Trend Rider,BTCUSDT,"{""action"":""sell""}"
2026-10-06 20:00:00,Other alert,ETHUSDT,price cross
`;
