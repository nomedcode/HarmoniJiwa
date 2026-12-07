# Bukti submit HarmoniJiwa

HarmoniJiwa berjalan di AWS Amplify Gen 3 (`ap-southeast-2`). Harmoni Assistant memakai Amazon Bedrock, dengan Amazon Nova 2 Lite untuk jawaban dan Cohere Embed Multilingual v3 untuk pencarian artikel. [Aplikasi produksi](https://harmonijiwa.faiq.codes)

## Deployment produksi

| Pemeriksaan | Hasil |
| --- | --- |
| Commit aplikasi | [`99fb91c`](https://github.com/nomedcode/HarmoniJiwa/commit/99fb91c092a036b468881f71d59929b9df98d3e0) |
| Deployment Amplify | `udbva0kydf` |
| Waktu selesai | 8 Desember 2026, 01.06.12 WIB |
| Status | `SUCCEEDED`, menerima 100% trafik alias produksi |
| Build lokal | Next.js keluar dengan kode `0` dan pemeriksaan TypeScript lulus |

## Pemeriksaan akses produksi

| Permintaan | Hasil |
| --- | --- |
| `GET /` | HTTP `200` |
| `GET /sumber` | HTTP `200` |
| `POST /api/assistant` tanpa login | HTTP `401`, `AUTH_REQUIRED` |

## Pencarian artikel setelah login

CloudWatch mencatat percobaan Harmoni Assistant pada 8 Desember 2026, **01.09.14 WIB**, di grup log `/aws/amplifygen3/harmonijiwa/production/runtime-logs.local`. Permintaan selesai dalam **1.999 ms** dan pencarian vektor menemukan tiga sumber.

```json
{"route":"/api/assistant","status":200,"latencyMs":1999,"mode":"vector","hits":3}
```

Pembacaan tabel `public.resources` setelah re-ingest mengonfirmasi bahwa ketiga artikel memiliki hash sesuai model Cohere dan embedding 1024 dimensi. Slug artikel yang diperiksa adalah `apa-itu-kesehatan-mental`, `mengenal-depresi`, dan `mengenal-gangguan-kecemasan`.
