import { type MouseEvent, useEffect, useRef, useState } from "react";
import {
  EquipmentPhoto,
  equipmentPhotoSrc,
} from "@/components/equipment-photo/equipment-photo.tsx";
import { MenuIcon } from "@/components/menu/menu-icon.tsx";
import styles from "./photo-lightbox.module.css";
import {
  isOnPhoto,
  LIGHTBOX_CLOSE_LABEL,
  LIGHTBOX_LABEL,
  LIGHTBOX_LOAD_ERROR,
  LIGHTBOX_TRIGGER_LABEL,
  type LightboxEvent,
  nextLightbox,
} from "./photo-lightbox.ts";

/**
 * 상세 화면의 큰 장비 사진. 사진이 있으면 누를 수 있는 버튼이고, 누르면 네이티브 <dialog>(showModal)로
 * 사진을 화면 가운데에 크게 띄운다. 사진 밖(배경)·Esc·닫기 버튼으로 닫고, 닫으면 사진 버튼으로 포커스를 돌려준다.
 * 사진이 없으면 지금의 "사진 없음" 칸 그대로다.
 */
export function EquipmentPhotoViewer({
  id,
  name,
  hasPhoto,
}: {
  id: string;
  name: string;
  hasPhoto: boolean;
}) {
  if (!hasPhoto) return <EquipmentPhoto id={id} name={name} hasPhoto={false} size="large" />;
  return <PhotoLightbox id={id} name={name} />;
}

function PhotoLightbox({ id, name }: { id: string; name: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const openRef = useRef(false);
  const [open, setOpen] = useState(false);
  // 처음 열 때까지는 큰 사진을 받지 않는다. 한 번 연 뒤에는 닫히는 페이드 동안 사진이 남도록 그대로 둔다.
  const [mounted, setMounted] = useState(false);
  const [failed, setFailed] = useState(false);

  const handle = (event: LightboxEvent) => {
    const change = nextLightbox(openRef.current, event);
    const dialog = dialogRef.current;
    if (change.open && !openRef.current) {
      setFailed(false);
      setMounted(true);
    }
    openRef.current = change.open;
    setOpen(change.open);
    if (!dialog) return;
    if (change.open && !dialog.open) dialog.showModal();
    if (!change.open && dialog.open) dialog.close();
    if (change.focusClose) closeRef.current?.focus();
    if (change.focusTrigger) triggerRef.current?.focus();
  };

  // 열려 있는 동안 뒤 화면(문서)이 스크롤되지 않게 한다.
  useEffect(() => {
    if (!open) return undefined;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, [open]);

  const onDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    const target = event.target;
    if (target === event.currentTarget) {
      handle("backdrop");
      return;
    }
    const image = imageRef.current;
    if (image && target === image) {
      const rect = image.getBoundingClientRect();
      const onPhoto = isOnPhoto(
        rect,
        { width: image.naturalWidth, height: image.naturalHeight },
        { x: event.clientX, y: event.clientY },
      );
      handle(onPhoto ? "photo" : "backdrop");
    }
    // 닫기 버튼·대체 문구를 누른 것은 각자 처리하거나 그대로 둔다.
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-label={LIGHTBOX_TRIGGER_LABEL}
        aria-haspopup="dialog"
        onClick={() => handle("open")}
      >
        <EquipmentPhoto id={id} name={name} hasPhoto size="large" />
      </button>
      {/* 배경 누름은 마우스 동작이고, 키보드로는 Esc와 닫기 버튼으로 닫는다. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Esc(cancel)와 닫기 버튼이 키보드 닫기를 맡는다 */}
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-label={LIGHTBOX_LABEL}
        onClick={onDialogClick}
        onCancel={(event) => {
          // Esc. 브라우저가 닫게 두지 않고 같은 규칙으로 닫아 포커스를 돌려준다.
          event.preventDefault();
          handle("escape");
        }}
        onClose={() => {
          // 다른 길로 닫혔을 때(브라우저가 직접 닫음) 상태를 맞춘다.
          if (openRef.current) {
            openRef.current = false;
            setOpen(false);
          }
        }}
      >
        <button
          ref={closeRef}
          type="button"
          className={styles.close}
          aria-label={LIGHTBOX_CLOSE_LABEL}
          onClick={() => handle("close-button")}
        >
          <MenuIcon name="close" className={styles.closeIcon} />
        </button>
        {mounted &&
          (failed ? (
            <p className={styles.fallback} role="status">
              {LIGHTBOX_LOAD_ERROR}
            </p>
          ) : (
            <img
              ref={imageRef}
              className={styles.photo}
              src={equipmentPhotoSrc(id)}
              alt={`${name} 사진`}
              onError={() => setFailed(true)}
            />
          ))}
      </dialog>
    </>
  );
}
