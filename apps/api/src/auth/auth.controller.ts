import { Controller, Header, HttpCode, Post } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { NonceResponse } from "./dto/nonce.response.ts";
import { NonceStore } from "./nonce.store.ts";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  private readonly nonces: NonceStore;

  constructor(nonces: NonceStore) {
    this.nonces = nonces;
  }

  @Post("nonce")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "1회용 nonce 발급",
    description:
      "로그인 메시지에 넣을 nonce를 발급한다. 서버 메모리에 두므로 API를 재시작하면 사라진다.",
  })
  @ApiOkResponse({ type: NonceResponse })
  issueNonce(): NonceResponse {
    const { nonce, expiresAt } = this.nonces.issue();
    return { nonce, expiresAt: expiresAt.toISOString() };
  }
}
