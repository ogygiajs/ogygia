/**
 * The test certificates (§10.5): a CA, the client certificate the emulated CDN presents to origin,
 * and the certificate origin serves under the emulator. Fixed and public, marked TEST ONLY in each
 * subject: a pin of one proves nothing in production, where `check()` reports it.
 *
 * @packageDocumentation
 */

/** A test CA, a client certificate signed by it, the certificate's key, and its pin. */
export interface TestCert {
	readonly ca: string;
	readonly cert: string;
	readonly key: string;
	/** The certificate's SHA-256, lower-case hex: what `mtls({ pins })` takes. */
	readonly pin: string;
}

const CA = `
-----BEGIN CERTIFICATE-----
MIIBiDCCAS6gAwIBAgIUC6aQbQBLFpwIiZvVNK8Z2LHlScowCgYIKoZIzj0EAwIw
KTEnMCUGA1UEAwweb2d5Z2lhIHBvc3RyZW5kZXIgVEVTVCBPTkxZIENBMCAXDTI2
MTIyMjEyNDM1OFoYDzIxMjYxMTI4MTI0MzU4WjApMScwJQYDVQQDDB5vZ3lnaWEg
cG9zdHJlbmRlciBURVNUIE9OTFkgQ0EwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNC
AATiNZvtKaIm6WdLJy4H+vIM/abgSt0h57x27kPJNONCiwXoHWGf8s+ujXXrWcfn
cX0C6HWegkvVROlgmTTjgnMfozIwMDAdBgNVHQ4EFgQUZm2ODKunfjlzHHHYf6pK
P/mnqGgwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiAralE3Kh8H
kBEpmstWbJGv1SQdA4s4+ujPBscqot26VQIhALgk3k+z+jUnb5OLdNLFATm5ige/
8WEue33t+k03JHHB
-----END CERTIFICATE-----
`;

/** The client certificate the emulated edge presents (§10.5). Test-only. */
export const TEST_EDGE_CERT: TestCert = {
	ca: CA,
	cert: `
-----BEGIN CERTIFICATE-----
MIIBbjCCARWgAwIBAgIUT3+XvDgqpHg281T+3Qcz6yyQhIswCgYIKoZIzj0EAwIw
KTEnMCUGA1UEAwweb2d5Z2lhIHBvc3RyZW5kZXIgVEVTVCBPTkxZIENBMCAXDTI2
MTIyMjEyNDM1OFoYDzIxMjYxMTI4MTI0MzU4WjArMSkwJwYDVQQDDCBvZ3lnaWEg
cG9zdHJlbmRlciBURVNUIE9OTFkgZWRnZTBZMBMGByqGSM49AgEGCCqGSM49AwEH
A0IABBSX4XMFZwG2VozAl5sxdC5KEMaMSFTh7ZPwdy4P/pQY6w+aBGUN12d9pbMI
36MPyH5WpbNAb4iRtQrWqHxfwOKjFzAVMBMGA1UdJQQMMAoGCCsGAQUFBwMCMAoG
CCqGSM49BAMCA0cAMEQCIFE7Bmv8g4STMZU3MvgCQZU++wXX9m1l6iWuDopOfnYc
AiAKoy7lZOoTdrz9LZtn3BNwmsaSj9NXCyvYrWdNU3F2tg==
-----END CERTIFICATE-----
`,
	key: `
-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgRb6QHIyl5yjJq8SJ
aG6w54bfXhg+AhyIGv0clT2hYAGhRANCAAQUl+FzBWcBtlaMwJebMXQuShDGjEhU
4e2T8HcuD/6UGOsPmgRlDddnfaWzCN+jD8h+VqWzQG+IkbUK1qh8X8Di
-----END PRIVATE KEY-----
`,
	pin: '5281bcf1c1909427e681194d8b6a096a2e1f82a5db95ecfc3b652d2297aab7fa'
};

/** The certificate origin serves behind the emulator (localhost, 127.0.0.1), signed by the same CA. */
export const TEST_ORIGIN_CERT: { readonly cert: string; readonly key: string } = {
	cert: `
-----BEGIN CERTIFICATE-----
MIIBdTCCARqgAwIBAgIUT3+XvDgqpHg281T+3Qcz6yyQhIwwCgYIKoZIzj0EAwIw
KTEnMCUGA1UEAwweb2d5Z2lhIHBvc3RyZW5kZXIgVEVTVCBPTkxZIENBMCAXDTI2
MTIyMjEyNDM1OFoYDzIxMjYxMTI4MTI0MzU4WjAUMRIwEAYDVQQDDAlsb2NhbGhv
c3QwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQevqS1lpaWMSEqxtu3nWP60zgR
GG9TTBxy76wOqyWAKYGkXDTRcRj7TZPNiDANMhM0Zur2XwVdu+cVKn0FCBxEozMw
MTATBgNVHSUEDDAKBggrBgEFBQcDATAaBgNVHREEEzARgglsb2NhbGhvc3SHBH8A
AAEwCgYIKoZIzj0EAwIDSQAwRgIhAIknfuJykaiBEg19JzmzLcl62jg3UsEeGjAw
ESb90brbAiEA1y5s2XvZ/UEO046eAEN/mU5zn+DHsA4IFhLUyY8XjH0=
-----END CERTIFICATE-----
`,
	key: `
-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgf8KwHtIrgTHM/0Aj
G2GDrK+ysXfa14X1Jdnsi1l10OWhRANCAAQevqS1lpaWMSEqxtu3nWP60zgRGG9T
TBxy76wOqyWAKYGkXDTRcRj7TZPNiDANMhM0Zur2XwVdu+cVKn0FCBxE
-----END PRIVATE KEY-----
`
};
