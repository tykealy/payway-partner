import { createHmac } from "node:crypto";
import { decryptWithRSA, encryptWithRSA } from "./crypto.js";
import { execute } from "./execute.js";
import { formatRequestTime } from "./utils.js";
import type {
  InquiryByPublicKeyParams,
  InquiryResponse,
  MerchantInfo,
  PartnerRequestFields,
  PartnerResponse,
  PayloadBuilderResponse,
  PayWayPartnerConfig,
  RegisterMerchantParams,
  RegisterMerchantResponse,
} from "./types.js";

export class PayWayPartnerClient implements PayWayPartnerConfig {
  readonly base_url: string;
  readonly #endpoint: string;
  readonly partner_id: string;
  readonly #partnerKey: string;
  readonly rsa_public_key: string;
  readonly referer: string;
  readonly hash_encoding: "hex" | "base64";

  constructor(config: PayWayPartnerConfig) {
    const baseUrl = config.base_url;
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new Error("PayWay base_url must be a valid HTTPS URL");
    }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
      throw new Error("PayWay base_url must use HTTPS without credentials, a query, or a fragment");
    }
    this.base_url = baseUrl;
    this.#endpoint = `${url.origin}${url.pathname.replace(/\/+$/, "")}/api/merchant-portal/online-self-activation`;
    this.partner_id = config.partner_id;
    this.#partnerKey = config.partner_key;
    this.rsa_public_key = config.rsa_public_key;
    this.referer = config.referer;
    this.hash_encoding = config.hash_encoding ?? "hex";
  }

  get partner_key(): string {
    return this.#partnerKey;
  }

  private buildPayload<T extends PartnerResponse>(
    path: string,
    data: object,
    requestTime: string,
    referenceId?: string,
  ): PayloadBuilderResponse<T> {
    const request_data = encryptWithRSA(
      this.rsa_public_key,
      JSON.stringify(data),
    );
    const hash = createHmac("sha256", this.#partnerKey)
      .update(this.partner_id + request_data + requestTime)
      .digest(this.hash_encoding);
    const fields: PartnerRequestFields = {
      request_time: requestTime,
      partner_id: this.partner_id,
      request_data,
      hash,
    };
    if (referenceId !== undefined) fields.reference_id = referenceId;
    return {
      url: `${this.#endpoint}/${path}`,
      method: "POST",
      contentType: "application/json",
      headers: { "Content-Type": "application/json", referer: this.referer },
      body: fields,
    };
  }

  registerMerchant(
    params: RegisterMerchantParams,
  ): Promise<RegisterMerchantResponse> {
    return execute(
      this.buildPayload<RegisterMerchantResponse>(
        "new-merchant",
        params,
        formatRequestTime(new Date()),
        params.register_ref,
      ),
    );
  }

  getMerchantByReference(register_ref: string): Promise<InquiryResponse> {
    const time = formatRequestTime(new Date());
    const data = { register_ref };
    const request = this.buildPayload<InquiryResponse>(
      "get-mc-credential-info",
      data,
      time,
    );
    return execute(request);
  }

  getMerchantByPublicKey(
    params: InquiryByPublicKeyParams,
  ): Promise<InquiryResponse> {
    const time = formatRequestTime(new Date());

    const proof = this.partner_id + params.merchant_key + time;
    const data: Record<string, string> = {
      merchant_key: params.merchant_key,
      currency: params.currency,
      public_key_hash_encrypt: createHmac("sha512", params.public_key)
        .update(proof)
        .digest("hex")
        .toUpperCase(),
    };
    if (params.rsa_public_key)
      data.rsa_public_key_hash_encrypt = encryptWithRSA(
        params.rsa_public_key,
        proof,
      );
    const request = this.buildPayload<InquiryResponse>("get-mc-info", data, time);
    return execute(request);
  }

  decryptInquiryData<T = MerchantInfo>(data: string, privateKey: string): T {
    return JSON.parse(decryptWithRSA(privateKey, data)) as T;
  }
}
