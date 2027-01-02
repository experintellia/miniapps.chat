// What a new passkey is called in the list: the product, if its model number (AAGUID) is a known one, else how it connects,
// and where it was added. Anybody can change the name afterwards. Browsers give the model number without asking people
// for more (Firefox since 153); nobody checks it, so it is good for a name only.
"use strict";

const passkeyName = (() => {
  // from https://github.com/passkeydeveloper/passkey-authenticator-aaguids, products of one family together
  const MODELS = [
    ["1Password", "bada5566a7aa401fbd9645619a55120d"],
    ["Bitwarden", "d548826e79b4db40a3d811116f7e8349"],
    ["Apple Passwords", "dd4ec289e01d41c9bb8970fa845d4bf2 fbfc3007154e4ecc8c0b6e020557d7bd"],
    ["Google Password Manager", "ea9b8d664d011d213ce4b6b48cb575d4"],
    ["Windows Hello", "08987058cadc4b81b6e130de50dcbe96 6028b017b1d44c02b4b3afcdafc96bb2 9ddd1817af5a4672a2b93e3dd95000a9"],
    ["Microsoft Password Manager", "d345266801fd4c12926c83a4204853aa"],
    ["Chrome on Mac", "adce000235bcc60a648b0b25f1f05503"],
    ["Edge on Mac", "771b48fdd3d44f749232fc157ab0507a"],
    ["Proton Pass", "50726f746f6e5061737350726f746f6e"],
    ["KeePassXC", "fdb141b25d84443e8a354698c205a502"],
    ["KeePassDX", "eaecdef21c3156348639f1cbd9c00a08"],
    ["Dashlane", "531126d6e717415c93203d9aa6981239"],
    ["NordPass", "b84e404815dc4dd08640f4f60813c8af"],
    ["Keeper", "0ea242b443c44a1b8b17dd6d0b6baec6"],
    ["LastPass", "b78a0a556ef8d246a042ba0f6d55050c"],
    ["Enpass", "f38095407f1449c1a8b38f813b225541"],
    ["Samsung Pass", "53414d53554e47000000000000000000"],
    ["AliasVault", "a11a5faa9f324b8c8c5d2f7d13e8c942"],
    ["YubiKey 5", "03012cb74fb242e79e8da81f10e2a5e9 0a3571579b184c8a920ed156e972b2f8 0ebd9f2cf685441c8c3ea02a234a840a 19083c3d83834b18bc038f1c9ab2fd1b 1ac71f64468d4fe0bef10e5f2f551f18 20ac7a17c814483393fe539f0d5e3389 246731496c8642e798d9433fb5b73296 2fc0579f811347eab116bb5a8db9202a 3124e301f14e4e38876dfbeeb090e7bf 34f5766d15364a2490330e294e510fb0 3a662962c6d44023bebb98ae92e78e20 3aa78eb1ddd846a8a8218f8ec57a7bd5 3b24bf491d454484a91713175df0867b 3ec9c8d3a5a7415ba7b5f1d606368d3f 41e39911c6694811b860c6ad0b411b96 4599062e69264fe795669e8fb1aedaa0 4fc84f1625454e53b8fc7bf4d7282a10 524de2de982f49b4a7692b5e3b73ad79 57f7de54c8074eabb1c61c9be7984e92 5b0e46badb0244acb979ca9b84f5e335 62e54e98c2094df3b692de71bb6a8528 662ef48a95e24aaaa6c15b9c40375824 6ab56fad881f4a43acb20be065924522 73bb0cd4e50249b89c6fb59445bf720b 79f3c8ba9e35484b8f4753a5a0f5c630 7b96457de3cd432b9cebc9fdd7ef7432 7dab85a5d16d4eafa7ef4c1385b151c5 8520342148f943559bc88a53846e5083 905b4cb4ed6f4da992fc45e0d4e9b5c7 9a3f2abda73d439c9ee71b53a857eaa7 9e66c661e428452aa8fb51f7ed088acf 9eb7eabc9db549a1b6c3555a802093f4 a02167b9ae714ac79a0706432ebb6f1c a25342c03cdc44148e46f4807fca511c b2c1a50bdad84dc7ba4d0ce9597904bc b90e7dc1316e4feea25a56a666a670fe c1f9a0bc1dd2404ab27f8e29047a43fd c3479970e58a4f70836f853bf42fb063 c5ef55ffad9a4b9fb580adebafe026d0 cb69481e8ff7403993ec0a2729a154a8 ce6bf97f9f694ba7903297adc6ca5cf1 d2fbd093ee62488d9dad1e36389f8826 d7781e5de35346aaafe23ca49f13332a eb7ef748cbe04b40b8f607bd2d592d35 ee882879721c491397753dfcce97072a f4ce5fc057d346f5a736efb7d5bc63b5 fa2b99dc9e3942578f924a30d23c4118 fcc0118fcd45435b8da19782b2da0715 ff4dac45ede84ec2acedcf66103f4335"],
    ["YubiKey Bio", "347449134f574e6ea527e9ec3c4b94e6 58276709bb4b4bb3baf160eea99282a7 6ec5cff2a0f94169945bf33b563f7b99 7409272d1ff94e109fc9ac0019c124fd 7d1351a6e0974852b8bfc9ac5c9ce4a3 83c47309aabb410884708be838b573cb 8c39ee867f9a4a959ba3f6b097e5c2ee 90636e1fef8243bfbdcf5255f139d12f 97e6a830c952474095fc7c78dc97ce47 9806a2c8c0da478eb4ca620005d34182 9dd8d5932213438a97f8d6b813d51c27 ad08c78a4e4149b986a2ac15b06899e2 add924330d694026816629b25bce64e9 ba0a926640d840489786d710b5474752 d8522d9f575b486688a9ba99fa02f35b dc5e949df93943b39877a85c7186b753 dd86a2da86a04cbeb4624bd31f57bc6f"],
    ["Security Key by Yubico", "0bb43545fd2c418587ddfeb0b2916ace 149a20218ef6413396b881f8d5b7f1f5 2772ce93eb4b40908b73330f48477d73 47ab2fb466ac41849ae186be814012d5 6d44ba9bf6ec2e49b9300c8fe920cb73 72c6b72d85124c6683599d3d10d9222f 760eda3600aa4d29855b4012a182cdeb 9ff4cc6561544fffba099e2af7882ad2 a4e9fc6d4cbe4758b8ba37598bb5bbaa b7d3f68e88a6471e9ecf2df26d041ede b92c3f9ac0144056887f140a2501163b e77e3c6405e3428b88240cbeb04b829d ed042a3a4b224455bb69a267b652ae7e f8a011f38c0a4d15800617111f9edc7d"],
    ["Solo Tap", "8976631bd4a0427f57730ec71c9e0279"],
    ["Solo", "8876631bd4a0427f57730ec71c9e0279"],
    ["Nitrokey 3", "2cd2f727f6ca44da8f485c2e5da000a2"],
    ["Token2", "ab32f0c62239afbbc470d2ef4e254db7 eabb46cce24180bfae9e96fa6d2975cf"],
    ["Google Titan", "42b4fb4a286643b29bf76c6669c2e5d3"],
    ["OnlyKey", "998f358b2dd24cbea43ae8107438dfb3"],
    ["Feitian", "12755c328ad146eb881ce0b38d848b09 12ded7454bed47d4abaae713f51d6393 234cd40335a24cc2801577ea280c77f5 238ab2f5b57f4917b3c63d3c6c0c350f 260e3021482d442d838c7edfbe153b7e 2bff89f2323a48fcb7c89ff7fe87c07e 2c0df83292de4be1841288a8f074df4a 395890999a7549fcafaa801ca211c62a 3e22415d7fdf4ea48a0cdd60c4249b9d 42df17de06ba4177a2bb6701be1380d6 4c0cf95d2f4043b5ba424c83a11c04ba 77010bd7212a4fc9b236d2ca5e9d4084 78ba3993d7844f448d6ecc0a8ad5230e 833b721aff5f4d00bb2ebdda3ec01e29 a02140b70cbd42e1a9b5a39da2545114 b6ede29c3772412c8a78539c1f4c62d2 ee041bce25e54cdb8f86897fd6418464"],
    ["Ledger", "1d8cac4647a13386af50e88ae46fe802 341e4da93c2e81035a9faad887135200 58b44d0b0a7cf33afd48f7153c871352 6e24d385004a16a07bfeefd963845b34 b3315166f36cb05ffea866a3dfdad171 fcb1bcb4f370078c6993bc24d0ae3fbe"],
    ["Swissbit iShield", "5d629218d3a511edafa10242ac120002 5eaff75add43451faf9f87c9eeae293e 7787a48213e847848a06c7ed49a7aaf4 817cdab80d514de1a821e25b88519cf3 931327ddc89b406ca81eed7058ef36c6 e400ef8c711d4692af467f2cf7da23ad"],
    ["Cryptnox", "1d1b4e3376a147fb97a014b10d0933f1 9c835346796b4c278898d6032f515cc5"],
    ["Excelsecu eSecu", "0d9b2e56566bc3932940f821b7f15d6d 20f0be989af9986a4b428eca4acb28e4 6002f0333c07ce3ed0f70ffe5ed42543 a3975549b191fd67b8fb017e2917fdb3 bbf4b6a7679df6fcc4f28ac0ddf9015a cdbdaea2c415507350f7c04e968640b6 d384db224d50ebde2eac5765cf1e2a44 f573f209b7fbb261671ad7cf624cc812 fbefdf68fe860106213e4d5fa24cbe2e"],
    ["Thetis", "1f8e43df71ffe11dbea3c4ee7003b232"],
  ];
  /** The model number, in hex without dashes. */
  function model(r) {
    const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    if (r.getAuthenticatorData) return hex(new Uint8Array(r.getAuthenticatorData()).slice(37, 53));
    // password managers may leave that out: then from the whole answer, after the key "authData" and the length
    const all = hex(new Uint8Array(r.attestationObject)), at = all.indexOf("686175746844617461");
    const skip = { 58: 4, 59: 6 }[all.slice(at + 18, at + 20)];
    return at < 0 || !skip ? "" : all.slice(at + 18 + skip + 74, at + 18 + skip + 106);
  }
  function kind(c) {
    const id = model(c.response);
    const known = id.length === 32 && MODELS.find(([, ids]) => ids.split(" ").includes(id));
    if (known) return known[0];
    const ways = c.response.getTransports?.() || [];
    if (c.authenticatorAttachment === "platform" || ways.includes("internal")) return "";
    const plugs = [["usb", "USB"], ["nfc", "NFC"], ["ble", "Bluetooth"]].filter(([t]) => ways.includes(t)).map(([, n]) => n);
    if (plugs.length) return `Security key (${plugs.join(", ")})`;
    return ways.includes("hybrid") ? "Phone or tablet" : "";
  }
  function where() {
    const ua = navigator.userAgent;
    return [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/CrOS/, "Chromebook"], [/Mac OS X/, "Mac"], [/Windows/, "Windows"], [/Linux/, "Linux"]].find(([r]) => r.test(ua))?.[1] || "an unknown device";
  }
  return (c) => {
    let what = "";
    try { what = kind(c); } catch {} // a name isn't worth failing for
    return what ? `${what}, added on ${where()}` : `Made on ${where()}`;
  };
})();
