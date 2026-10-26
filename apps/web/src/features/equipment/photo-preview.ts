// 장비 등록·수정에서 고른 사진의 미리보기(사용자 요청 2026-10-26). 주소는 브라우저 안에서만 만들고
// (URL.createObjectURL) API로 보내지 않는다. 사진은 지금처럼 등록·저장 버튼을 누를 때 올린다.
// 웹은 사진 형식·크기를 미리 거르지 않으므로(equipment-form.ts), API가 거부한 사진은 미리보기를 거둔다.
// 브라우저가 그리지 못한 파일도 미리보기를 보이지 않는다(SelectedPhotoPreview).

import { useEffect, useState } from "react";

/** 미리보기 주소를 만들고 해제하는 함수. 기본은 브라우저의 URL이고, 테스트는 가짜를 넘긴다. */
export interface ObjectUrls {
  createObjectURL(file: Blob): string;
  revokeObjectURL(url: string): void;
}

/** 파일 하나와 그 파일로 만든 미리보기 주소. */
export interface PhotoPreview {
  file: File;
  url: string;
}

/** 미리 볼 파일. 고른 파일이 없거나 API가 그 사진을 거부했으면(형식·크기 오류) null이다. */
export function previewFile(photo: File | null, photoError: string | undefined): File | null {
  return photo && !photoError ? photo : null;
}

/**
 * file의 미리보기 주소를 만들어 show로 알리고, 그 주소를 해제하는 정리 함수를 돌려준다.
 * file이 null이면 주소를 만들지 않고 show(null)만 한다. useEffect가 file이 바뀔 때(다른 파일,
 * 선택 지움, 거부)와 화면을 떠날 때 정리 함수를 부르므로 해제하지 않은 주소는 하나만 남는다.
 */
export function openPhotoPreview(
  file: File | null,
  show: (preview: PhotoPreview | null) => void,
  urls: ObjectUrls = URL,
): () => void {
  if (!file) {
    show(null);
    return () => {};
  }
  const url = urls.createObjectURL(file);
  show({ file, url });
  return () => {
    urls.revokeObjectURL(url);
  };
}

/**
 * 지금 파일의 미리보기 주소. 파일이 바뀐 직후 효과가 돌기 전에는 앞 파일의 주소가 상태에 남아 있으므로
 * 파일이 같을 때만 돌려준다(앞 사진이나 해제한 주소를 그리지 않는다).
 */
export function previewUrlFor(preview: PhotoPreview | null, file: File | null): string | null {
  return file && preview?.file === file ? preview.url : null;
}

/** 고른 사진의 미리보기 주소. 미리 볼 파일이 없으면 null이다. */
export function usePhotoPreviewUrl(file: File | null, urls: ObjectUrls = URL): string | null {
  const [preview, setPreview] = useState<PhotoPreview | null>(null);
  useEffect(() => openPhotoPreview(file, setPreview, urls), [file, urls]);
  return previewUrlFor(preview, file);
}
