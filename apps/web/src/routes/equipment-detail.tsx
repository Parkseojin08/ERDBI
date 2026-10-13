import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { EquipmentPhoto } from "../components/equipment-photo.tsx";
import { RegisteredGate } from "../components/registered-gate.tsx";
import { api } from "../lib/api-client.ts";
import { describeError } from "../lib/error-messages.ts";

const route = getRouteApi("/equipment/$id");

/** 장비 상세(기본). 장비명·사진과 신청으로 이동한다. 현재 상태·배지 이력은 6단계에서 더한다. */
export function EquipmentDetailPage() {
  return <RegisteredGate>{(me) => <EquipmentDetail isAdmin={me.isAdmin} />}</RegisteredGate>;
}

function EquipmentDetail({ isAdmin }: { isAdmin: boolean }) {
  const { id } = route.useParams();
  const detail = useQuery({
    queryKey: ["equipment", "detail", id],
    queryFn: () => api.getEquipment(id),
    retry: false,
  });

  if (detail.isPending) {
    return (
      <section className="card">
        <p>장비를 불러오는 중입니다.</p>
      </section>
    );
  }

  if (detail.isError) {
    return (
      <section className="card stack">
        <p className="error" role="alert">
          장비를 불러오지 못했습니다. {describeError(detail.error)}
        </p>
        <Link to="/">장비 목록으로</Link>
      </section>
    );
  }

  const equipment = detail.data;
  return (
    <section className="card stack">
      <h1>{equipment.name}</h1>
      <EquipmentPhoto
        id={equipment.id}
        name={equipment.name}
        hasPhoto={equipment.hasPhoto}
        size="large"
      />
      <div className="actions">
        <Link to="/requests/new" search={{ equipmentId: equipment.id }} className="button-link">
          신청
        </Link>
        {isAdmin && (
          <Link
            to="/equipment/$id/edit"
            params={{ id: equipment.id }}
            className="button-link secondary"
          >
            수정
          </Link>
        )}
        <Link to="/">장비 목록으로</Link>
      </div>
    </section>
  );
}
