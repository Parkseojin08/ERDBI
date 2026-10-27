// 로그인 메시지 검증(백엔드 API 설계 4절): SIWE(EIP-4361) 메시지의 도메인·nonce·체인 ID와
// 지갑 서명(personal_sign, EIP-191)을 viem으로 확인한다. 서명 검증은 노드를 거치지 않는다.
import { type LowercaseAddress, normalizeAddress } from "@erbdi/shared";
import { Inject, Injectable } from "@nestjs/common";
import { type Hex, verifyMessage } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { ProblemException } from "../common/problem/problem.ts";
import { APP_CONFIG, type AppConfig } from "../config/config.ts";
import { NonceStore } from "./nonce.store.ts";

/** 메시지의 Version. EIP-4361은 1만 정의한다. */
const SIWE_VERSION = "1";

@Injectable()
export class SiweVerifier {
  private readonly nonces: NonceStore;
  private readonly chainId: number;
  private readonly webOrigin: string;
  /** 메시지 첫 줄의 도메인: 웹 주소의 호스트(포트 포함). 예: localhost:5173 */
  private readonly domain: string;
  /** 메시지에 스킴이 있으면 웹 주소의 스킴과 같아야 한다. 예: http */
  private readonly scheme: string;

  constructor(nonces: NonceStore, @Inject(APP_CONFIG) config: AppConfig) {
    const web = new URL(config.webOrigin);
    this.nonces = nonces;
    this.chainId = config.chainId;
    this.webOrigin = config.webOrigin;
    this.domain = web.host;
    this.scheme = web.protocol.slice(0, -1);
  }

  /**
   * 메시지와 서명을 검증하고 서명한 지갑 주소(소문자)를 돌려준다.
   * 메시지에서 nonce를 읽을 수 있으면 그 nonce는 결과와 관계없이 쓴 것으로 처리한다.
   */
  async verify(message: string, signature: Hex): Promise<LowercaseAddress> {
    // viem의 파서는 항목을 정규식으로 읽을 뿐 EIP-4361 ABNF 전체를 검사하지 않는다(주소의
    // EIP-55 대소문자, statement 문자 범위 등). 받아들이는 범위는 명세 설명(openapi.ts)에 적고
    // test/http/auth/login.http.test.ts가 고정한다. 검사를 바꾸면 둘을 함께 고친다.
    const fields = parseSiweMessage(message);
    const { address, domain, uri, version, chainId, nonce, issuedAt } = fields;
    if (
      address === undefined ||
      domain === undefined ||
      uri === undefined ||
      version !== SIWE_VERSION ||
      chainId === undefined ||
      nonce === undefined ||
      issuedAt === undefined ||
      Number.isNaN(issuedAt.getTime())
    ) {
      throw new ProblemException("siwe-message-invalid", {
        detail: "EIP-4361 형식이 아니거나 필수 항목이 없다",
      });
    }
    if (!this.nonces.consume(nonce)) {
      throw new ProblemException("nonce-invalid");
    }
    if (
      domain !== this.domain ||
      (fields.scheme !== undefined && fields.scheme !== this.scheme) ||
      !this.isWebUri(uri)
    ) {
      throw new ProblemException("siwe-domain-mismatch", {
        detail: `도메인은 ${this.domain}, URI는 ${this.webOrigin}이어야 한다`,
      });
    }
    if (chainId !== this.chainId) {
      throw new ProblemException("siwe-chain-mismatch", {
        detail: `Chain ID는 ${this.chainId}이어야 한다`,
      });
    }
    // Expiration Time·Not Before가 있으면 지금이 그 범위 안이어야 한다.
    if (!validateSiweMessage({ message: fields, time: new Date() })) {
      throw new ProblemException("siwe-message-invalid", {
        detail: "메시지의 유효 기간(Expiration Time·Not Before) 밖이다",
      });
    }
    if (!(await this.isSignedBy(address, message, signature))) {
      throw new ProblemException("signature-invalid");
    }
    return normalizeAddress(address);
  }

  private isWebUri(uri: string): boolean {
    try {
      return new URL(uri).origin === this.webOrigin;
    } catch {
      return false;
    }
  }

  private async isSignedBy(address: Hex, message: string, signature: Hex): Promise<boolean> {
    try {
      return await verifyMessage({ address, message, signature });
    } catch {
      // 서명 형식이 틀리면 viem이 예외를 던진다.
      return false;
    }
  }
}
