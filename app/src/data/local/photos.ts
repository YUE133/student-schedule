/**
 * 本地模式的照片。
 *
 * 照片本来的形态就是 **base64 dataURL 字符串**（`PhotosPage` 先 compress 再
 * POST，后端存进 LONGTEXT）—— 所以「本地化」真的就只是换个地方存这个字符串，
 * 没有文件系统、没有 Blob、没有 FormData。
 *
 * 也正因为它是字符串，IndexedDB 才是必须的：一张几百 KB，localStorage 撑不住。
 */
import { ApiError } from '@/api/http'
import type { Photo } from '@/types'
import { TABLE, deleteOne, getAll, getOne, nextSeq, putOne, type Row } from './db'
import { newId } from './id'
import * as ledger from './points'

type PhotoRow = Photo & Row

function strip(row: PhotoRow): Photo {
  const out = { ...row } as Partial<PhotoRow>
  delete out._seq
  return out as Photo
}

export async function list(): Promise<Photo[]> {
  const rows = await getAll<PhotoRow>(TABLE.photos)
  // 与后端一致：新拍的在前
  return rows.sort((a, b) => b._seq - a._seq).map(strip)
}

export async function create(b: Omit<Photo, 'id'>): Promise<Photo> {
  const photo: Photo = { ...b, id: newId('lp') }
  await putOne<PhotoRow>(TABLE.photos, { ...photo, _seq: await nextSeq() })
  // 幂等键就是照片 id：一张照片只加一次分。label 与后端 photos.cjs 一字不差
  await ledger.award('photo', photo.id, `上传现场照片 · ${b.placeName || '未标注地点'}`)
  return photo
}

export async function remove(id: string): Promise<void> {
  const row = await getOne<PhotoRow>(TABLE.photos, id)
  if (!row) throw new ApiError(400, '照片不存在')
  await deleteOne(TABLE.photos, id)
}
