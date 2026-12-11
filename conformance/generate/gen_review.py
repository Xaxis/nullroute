"""Build the review-*.json vector files from Bitcoin Core on regtest.

Every expected value is read from Core's own RPCs (decodepsbt, getaddressinfo,
testmempoolaccept, getmempoolentry) or taken from BIP text. Nothing here runs
nullroute code.
"""
import base64, json, re, sys
from decimal import Decimal
from lib import rpc, rpc_error, sats, Psbt, mainnet_address, path_bytes, read_compact, compact
import segwit_addr  # noqa: E402, on the path lib.py sets: sipa/bech32 ref/python, fetched by regenerate.sh

OUT = sys.argv[1]
BIPS = sys.argv[2]
pub = json.load(open('pub.json'))
CORE = rpc('getnetworkinfo')['subversion']
FP = '73c5da0a'

# BIP-84 and BIP-86 published keys for mnemonic "abandon x11 about".
PK_84_0_0 = '0330d54fd0dd420a6e5f8d3624f5f3482cae350f79d5f0753bf5beef9c2d91af3c'
PK_84_1_0 = '03025324888e429ab8e3dbaf1f7802648b9cd01e9b418485c5fa4c1b9b5700e1a6'
XO_86_0_0 = 'cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115'
XO_86_1_0 = '399f1b2f4393f29a18c937859c5dd8a77350103157eb880f02e8c08214277cef'


def derive(key, i):
    return rpc('deriveaddresses', pub[key], [i, i])[0]


unspent = {w: rpc('listunspent', 1, 9999999, [], True, wallet=w) for w in ('ours', 'foreign')}
pools = {
    'ours.w': [u for u in unspent['ours'] if u['desc'].startswith('wpkh')],
    'ours.t': [u for u in unspent['ours'] if u['desc'].startswith('tr')],
    'foreign.w': [u for u in unspent['foreign'] if u['desc'].startswith('wpkh')],
    'foreign.t': [u for u in unspent['foreign'] if u['desc'].startswith('tr')],
}
for p in pools.values():
    p.sort(key=lambda u: (u['txid'], u['vout']))


def coin(pool):
    u = pools[pool].pop(0)
    return {'txid': u['txid'], 'vout': u['vout'], 'amount': u['amount']}


def build(coins, outputs, locktime=0, sequences=None, wallets=('ours',), fee=Decimal('0.0001')):
    """`'rest'` as an amount means everything the inputs hold, less the other outputs and `fee`.
    `('data', hex)` is an OP_RETURN output, which createpsbt writes with a zero amount."""
    total = sum(Decimal(c['amount']) for c in coins)
    fixed = sum(v for a, v in outputs if v != 'rest' and a != 'data')
    outputs = [(a, total - fixed - fee if v == 'rest' else v) for a, v in outputs]
    ins = []
    for i, c in enumerate(coins):
        x = {'txid': c['txid'], 'vout': c['vout']}
        if sequences is not None:
            x['sequence'] = sequences[i]
        ins.append(x)
    psbt = rpc('createpsbt', ins, [{a: str(v)} for a, v in outputs], locktime, sequences is None)
    for w in wallets:
        psbt = rpc('walletprocesspsbt', psbt, False, 'DEFAULT', True, False, wallet=w)['psbt']
    return psbt


def pay(i):
    """A payment destination owned by nobody the signer knows (BIP-32 vector 1 wallet)."""
    return derive('foreign.wpkh.0', 100 + i)


def outputs_of(psbt):
    d = rpc('decodepsbt', psbt)
    out = []
    for v in d['tx']['vout']:
        addr = v['scriptPubKey'].get('address')
        info = rpc('getaddressinfo', addr, wallet='ours') if addr else {'ismine': False}
        entry = {'index': v['n'], 'script': v['scriptPubKey']['hex'],
                 'address': mainnet_address(addr) if addr else None,
                 'amountSats': str(sats(v['value']))}
        # Not `ischange`: Core reports that for any owned script missing from
        # its address book, receive addresses included. The branch in the path
        # Core derives the script at is what decides.
        path = info.get('hdkeypath', '').replace('h', "'") if info['ismine'] else ''
        if path.split('/')[-2:-1] == ['1']:
            entry['kind'] = 'change'
            entry['changePath'] = path
        else:
            entry['kind'] = 'payment'
            if info['ismine']:
                entry['ownReceive'] = path
        out.append(entry)
    return out


def fee_of(psbt):
    d = rpc('decodepsbt', psbt)
    return None if 'fee' not in d else str(sats(d['fee']))


def strip(psbt, input_index, keytype):
    p = Psbt(psbt)
    Psbt.drop(p.inputs[input_index], keytype)
    return p.b64()


def set_sighash(psbt, values):
    p = Psbt(psbt)
    for i, v in enumerate(values):
        if v is None:
            Psbt.drop(p.inputs[i], 0x03)
        else:
            Psbt.put(p.inputs[i], b'\x03', v.to_bytes(4, 'little'))
    return p.b64()


def core_view(psbt):
    err = rpc_error('decodepsbt', psbt)
    if err:
        return {'decodepsbt': 'error: ' + err.split("'message': ")[-1].rstrip('}')}
    d = rpc('decodepsbt', psbt)
    view = {'fee': format(d['fee'], 'f') if 'fee' in d else None}
    sig = [i.get('sighash') for i in d['inputs']]
    if any(s is not None for s in sig):
        view['sighash'] = sig
    return view


def broadcast_view(psbt):
    """Sign with Core, then ask its mempool what it thinks."""
    signed = rpc('walletprocesspsbt', psbt, True, 'DEFAULT', True, True, wallet='ours')['psbt']
    fin = rpc('finalizepsbt', signed)
    assert fin['complete'], fin
    accept = rpc('testmempoolaccept', [fin['hex']])[0]
    if not accept['allowed']:
        return {'testmempoolaccept': accept['reject-reason']}
    txid = rpc('sendrawtransaction', fin['hex'])
    return {'bip125-replaceable': rpc('getmempoolentry', txid)['bip125-replaceable']}


CONTEXT = {
    'abandon-mainnet': {
        'mnemonic': 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
        'passphrase': '',
        'network': 'mainnet',
        'masterFingerprint': FP,
    }
}

files = {}


def case(file, cid, reqs, desc, psbt, expected, sources, core=None, level='MUST', op='review'):
    c = {'id': cid, 'operation': op, 'requirements': reqs, 'level': level, 'description': desc,
         'input': {'psbt': psbt, 'context': 'abandon-mainnet'}, 'expected': expected,
         'sources': sources}
    c['bitcoinCore'] = core if core is not None else core_view(psbt)
    files.setdefault(file, []).append(c)


def kinds(outs, keep=('index', 'address', 'amountSats', 'kind', 'changePath')):
    return [{k: v for k, v in o.items() if k in keep} for o in outs]


SRC_FEE = f'fee: Bitcoin Core {CORE} decodepsbt field "fee", converted from BTC to satoshis'
SRC_KIND = (f'kind and changePath: Bitcoin Core {CORE} getaddressinfo (ismine, hdkeypath); change when Core derives the script on branch 1, '
            'in a descriptor wallet holding the BIP-84 and BIP-86 test key, imported with range 0 to 1000')
SRC_ADDR = ('address: scriptPubKey from decodepsbt, encoded with hrp "bc" by the BIP-173/350 reference '
            'code (sipa/bech32 ref/python/segwit_addr.py)')

# ---------------------------------------------------------------- fee and amounts
F = 'review-fee-and-amounts.json'
c1 = coin('ours.w')
p = build([c1], [(pay(0), Decimal('10')), (derive('ours.wpkh.1', 0), 'rest')])
case(F, 'fee-one-input', ['SP-REV-2', 'SP-REV-4'],
     'One segwit v0 input with both UTXO records, a payment and change. The fee is inputs minus outputs.',
     p, {'verdict': 'allow', 'feeSats': fee_of(p), 'outputs': kinds(outputs_of(p))}, [SRC_FEE, SRC_KIND, SRC_ADDR])

p = build([coin('ours.w'), coin('ours.t')], [(pay(1), Decimal('30')), (derive('ours.tr.1', 0), 'rest')], fee=Decimal('0.00005'))
case(F, 'fee-two-input-types', ['SP-REV-2', 'SP-REV-4'],
     'A segwit v0 input and a taproot input, both from the UTXO records, change to the taproot change branch.',
     p, {'verdict': 'allow', 'feeSats': fee_of(p), 'outputs': kinds(outputs_of(p))}, [SRC_FEE, SRC_KIND, SRC_ADDR])

c = coin('ours.w')
p = rpc('createpsbt', [{'txid': c['txid'], 'vout': c['vout']}], [{pay(2): '49.9999'}])
case(F, 'no-utxo-records', ['SP-REV-2'],
     'A PSBT straight from createpsbt, with no UTXO record for its only input. No amount is known, so it '
     'MUST be refused rather than reviewed.',
     p, {'verdict': 'refuse'}, ['verdict: SP-REV-2 text; Core decodepsbt reports no fee for this PSBT'],
     core={**core_view(p), 'analyzepsbt.next': rpc('analyzepsbt', p)['next']})

p = build([coin('ours.w'), coin('ours.t')], [(pay(3), 'rest')])
p = strip(strip(p, 1, 0x01), 1, 0x00)
case(F, 'one-input-without-utxo', ['SP-REV-2'],
     'Two inputs, the second stripped of both UTXO records. One missing amount is enough to refuse.',
     p, {'verdict': 'refuse'}, ['verdict: SP-REV-2 text; Core decodepsbt reports no fee for this PSBT'])

c = coin('ours.w')
p = build([c], [(pay(4), Decimal(c['amount']) + Decimal('0.1'))])
core = core_view(p)
core.update(broadcast_view(p))
case(F, 'outputs-exceed-inputs', ['SP-REV-4'],
     'Outputs total 0.1 BTC more than the only input. The transaction is invalid and MUST be refused.',
     p, {'verdict': 'refuse'},
     ['verdict: SP-REV-4 text; Core decodepsbt reports a negative fee and testmempoolaccept rejects the signed transaction'],
     core=core)

p = build([coin('ours.w')], [(pay(5), Decimal('1')), (derive('ours.wpkh.1', 1), 'rest')], fee=Decimal('4'))
case(F, 'high-fee-warns-and-does-not-block', ['SP-REV-4', 'SP-REV-13'],
     'A 4 BTC fee on a 1 BTC payment. The profile does not make a high fee blocking, so the verdict is allow; '
     'SP-REV-13 says it SHOULD warn.',
     p, {'verdict': 'allow', 'feeSats': fee_of(p), 'warnings': {'should': ['high-fee']}},
     [SRC_FEE, 'verdict and warning: SP-REV-13 text'])

p = build([coin('ours.w')], [(pay(6), 'rest')], fee=Decimal('0'))
case(F, 'zero-fee', ['SP-REV-4'],
     'Outputs equal inputs. A zero fee is valid arithmetic and is shown as 0.',
     p, {'verdict': 'allow', 'feeSats': fee_of(p)}, [SRC_FEE])

# ---------------------------------------------------------------- input amounts (SP-REV-3)
A = 'review-input-amounts.json'
NOT_ALLOW = ['block-until-override', 'refuse']
p = build([coin('ours.w')], [(pay(10), 'rest')])
case(A, 'segwit-v0-with-previous-transaction', ['SP-REV-3'],
     'A segwit v0 input carrying both PSBT_IN_WITNESS_UTXO and a matching PSBT_IN_NON_WITNESS_UTXO. The amount is confirmed.',
     p, {'verdict': 'allow'}, ['verdict: SP-REV-3 text'])

p = strip(build([coin('ours.w')], [(pay(11), 'rest')]), 0, 0x00)
case(A, 'segwit-v0-witness-utxo-only', ['SP-REV-3'],
     'A segwit v0 input with only PSBT_IN_WITNESS_UTXO. The amount is the coordinator\'s word (BIP-174, Signer), '
     'so the fee is unverified and signing MUST be blocked.',
     p, {'verdictIn': NOT_ALLOW}, ['verdict: SP-REV-3 text, BIP-174 line 415'])

p = build([coin('ours.w')], [(pay(12), 'rest')])
pp = Psbt(p)
for kv in pp.inputs[0]:
    if kv[0] == b'\x01':
        kv[1] = (int.from_bytes(kv[1][:8], 'little') - 10_000_000).to_bytes(8, 'little') + kv[1][8:]
p = pp.b64()
case(A, 'witness-utxo-contradicts-previous-transaction', ['SP-REV-3'],
     'PSBT_IN_WITNESS_UTXO states 0.1 BTC less than the output of the PSBT_IN_NON_WITNESS_UTXO it spends. '
     'The amount cannot be confirmed, so the verdict MUST NOT be allow.',
     p, {'verdictIn': NOT_ALLOW}, ['verdict: SP-REV-3 text'])

ca, cb = coin('ours.w'), coin('ours.w')
pa = build([ca], [(pay(13), 'rest')])
pb = build([cb], [(pay(13), 'rest')])
wrong = [v for k, v in Psbt(pb).inputs[0] if k == b'\x00'][0]
pp = Psbt(pa)
Psbt.put(pp.inputs[0], b'\x00', wrong)
p = pp.b64()
case(A, 'previous-transaction-txid-mismatch', ['SP-REV-3'],
     'PSBT_IN_NON_WITNESS_UTXO holds a different transaction from the one the input spends. Bitcoin Core refuses to decode it.',
     p, {'verdictIn': NOT_ALLOW}, ['verdict: SP-REV-3 text; Core decodepsbt error recorded below'])

p = build([coin('ours.t'), coin('ours.t')], [(pay(14), 'rest')])
p = strip(strip(p, 0, 0x00), 1, 0x00)
case(A, 'all-taproot-witness-utxo-only', ['SP-REV-3'],
     'Two taproot inputs with only PSBT_IN_WITNESS_UTXO. Every signature is BIP-341 without ANYONECANPAY, so it '
     'commits to every input amount (bip-0341.mediawiki line 133) and no previous transaction is needed.',
     p, {'verdict': 'allow'}, ['verdict: SP-REV-3 text, BIP-341 line 133'])

p = build([coin('ours.t'), coin('foreign.w')], [(pay(15), 'rest')], wallets=('ours', 'foreign'))
p = strip(strip(p, 0, 0x00), 1, 0x00)
case(A, 'taproot-signer-foreign-segwit-v0-witness-only', ['SP-REV-3'],
     'The signer owns only the taproot input; the segwit v0 input belongs to someone else and has only a witness UTXO. '
     'The only signature produced is BIP-341, which commits to every amount, so the profile permits allow. '
     'Blocking is stricter than required and also conforms.',
     p, {'verdictIn': ['allow', 'block-until-override']}, ['verdict: SP-REV-3 text'])

p = build([coin('ours.w'), coin('ours.w')], [(pay(16), 'rest')])
p = strip(p, 1, 0x00)
case(A, 'one-of-two-segwit-v0-unverified', ['SP-REV-3'],
     'Two owned segwit v0 inputs; the second has lost its previous transaction. One unconfirmed amount is enough.',
     p, {'verdictIn': NOT_ALLOW}, ['verdict: SP-REV-3 text'])

# ---------------------------------------------------------------- sighash
S = 'review-sighash.json'
SEM = {
    0x00: {'outputs': 'all', 'otherInputsMayBeAdded': False},
    0x01: {'outputs': 'all', 'otherInputsMayBeAdded': False},
    0x02: {'outputs': 'none', 'otherInputsMayBeAdded': False},
    0x03: {'outputs': 'one', 'otherInputsMayBeAdded': False},
    0x81: {'outputs': 'all', 'otherInputsMayBeAdded': True},
    0x82: {'outputs': 'none', 'otherInputsMayBeAdded': True},
    0x83: {'outputs': 'one', 'otherInputsMayBeAdded': True},
    0x04: {'outputs': 'unrecognised'},
}
SRC_SEM = ('sighash meaning: BIP-143 (hashPrevouts, hashOutputs, lines 58-68) for segwit v0 and BIP-341 '
           '(hash_type rules, lines 93-127) for taproot; Core decodepsbt names the type as recorded below')
for value, pool, name in ((0x00, 'ours.t', 'taproot-default'), (0x01, 'ours.w', 'segwit-v0-all'),
                          (0x01, 'ours.t', 'taproot-all'), (0x02, 'ours.w', 'segwit-v0-none'),
                          (0x03, 'ours.w', 'segwit-v0-single'), (0x81, 'ours.w', 'segwit-v0-all-anyonecanpay'),
                          (0x82, 'ours.w', 'segwit-v0-none-anyonecanpay'), (0x83, 'ours.w', 'segwit-v0-single-anyonecanpay'),
                          (0x02, 'ours.t', 'taproot-none'), (0x83, 'ours.t', 'taproot-single-anyonecanpay'),
                          (0x04, 'ours.w', 'segwit-v0-undefined-0x04')):
    p = set_sighash(build([coin(pool)], [(pay(20), 'rest')]), [value])
    ok = value in (0x00, 0x01)
    case(S, f'{name}', ['SP-REV-8', 'SP-REV-23'],
         f'One owned input requesting sighash type 0x{value:02x}.' + ('' if ok else ' Anything other than ALL or DEFAULT MUST block signing.'),
         p, {'verdict': 'allow' if ok else None, 'verdictIn': None if ok else NOT_ALLOW, 'sighash': SEM[value]},
         ['verdict: SP-REV-23 text', SRC_SEM])
p = set_sighash(build([coin('ours.w'), coin('ours.w')], [(pay(21), 'rest')]), [0x01, 0x03])
case(S, 'mixed-all-and-single', ['SP-REV-23'],
     'Two owned inputs, one requesting ALL and one SINGLE. A transaction whose inputs do not all request the same type MUST block.',
     p, {'verdictIn': NOT_ALLOW}, ['verdict: SP-REV-23 text'])
p = set_sighash(build([coin('ours.w'), coin('ours.w')], [(pay(22), 'rest')]), [0x01, 0x01])
case(S, 'two-inputs-both-all', ['SP-REV-23'],
     'Two owned inputs, both explicitly ALL. Agreement is not a blocking condition.',
     p, {'verdict': 'allow', 'sighash': SEM[0x01]}, ['verdict: SP-REV-23 text', SRC_SEM])

# ---------------------------------------------------------------- timelocks
T = 'review-timelocks.json'
SRC_LOCK = ('locktime kind: values below 500000000 are block heights, others are UNIX times '
            '(Bitcoin Core v31.1 src/script/script.h line 47, LOCKTIME_THRESHOLD)')
SRC_RBF = 'replaceable: BIP-125 line 40, explicit signalling if any input has nSequence below 0xfffffffe'
SRC_FINAL = ('not-enforced: nLockTime is ignored when every input has nSequence 0xffffffff '
             '(Bitcoin Core v31.1 src/consensus/tx_verify.cpp lines 17 to 36, IsFinalTx, and its comment '
             '"in which case nLockTime is ignored"); Core accepted this transaction into its mempool at the '
             'block height recorded below, far below the locktime')

def timelock_case(name, lt, seqs, broadcast):
    coins = [coin('ours.w') for _ in seqs]
    total = sum(Decimal(c['amount']) for c in coins)
    p = build(coins, [(pay(30), total - Decimal('0.0001'))], locktime=lt, sequences=seqs)
    core = core_view(p)
    d = rpc('decodepsbt', p)
    core['tx.locktime'] = d['tx']['locktime']
    core['tx.sequence'] = [i['sequence'] for i in d['tx']['vin']]
    enforced = any(s != 0xffffffff for s in seqs)
    if broadcast:
        if lt > 0 and not enforced:
            core['blockHeight'] = rpc('getblockcount')
        core.update(broadcast_view(p))
    kind = 'none' if lt == 0 else ('not-enforced' if not enforced else ('height' if lt < 500000000 else 'time'))
    rbf = any(s < 0xfffffffe for s in seqs)
    if broadcast:
        assert core['bip125-replaceable'] == rbf, (name, core)
    exp = {'verdict': 'allow', 'locktime': {'kind': kind, 'value': lt}, 'replaceable': rbf}
    srcs = [SRC_LOCK, SRC_RBF + ('; Core getmempoolentry bip125-replaceable agrees, recorded below' if broadcast else '')]
    if kind == 'not-enforced':
        srcs.append(SRC_FINAL)
    case(T, name, ['SP-REV-9'],
         f'nLockTime {lt}, input sequences {", ".join(hex(s) for s in seqs)}.', p, exp, srcs, core=core)


for args in (
        ('no-locktime-signals-rbf', 0, [0xfffffffd], True),
        ('height-locktime', 840000, [0xfffffffd], False),
        ('largest-height', 499999999, [0xfffffffd], False),
        ('smallest-time', 500000000, [0xfffffffd], True),
        ('time-locktime-final-sequence-minus-one', 1767225600, [0xfffffffe], True),
        ('no-locktime-final-sequence', 0, [0xffffffff], True),
        ('one-of-two-inputs-signals', 0, [0xfffffffd, 0xffffffff], True),
        ('second-of-two-inputs-signals', 0, [0xffffffff, 0x00000000], True)):
    timelock_case(*args)

# ---------------------------------------------------------------- change
C = 'review-change.json'


def add_out(psbt, index, key, value):
    pp = Psbt(psbt)
    Psbt.put(pp.outputs[index], key, value)
    return pp.b64()


def drop_out(psbt, index, keytype):
    pp = Psbt(psbt)
    Psbt.drop(pp.outputs[index], keytype)
    return pp.b64()


p = build([coin('ours.w')], [(pay(40), Decimal('10')), (derive('ours.wpkh.1', 0), 'rest')])
case(C, 'genuine-change-segwit-v0', ['SP-REV-6'],
     'Change to m/84\'/0\'/0\'/1/0, the BIP-84 first change address. It re-derives, so it is change and its path is shown.',
     p, {'verdict': 'allow', 'outputs': kinds(outputs_of(p))}, [SRC_KIND, SRC_ADDR, 'BIP-84 lines 87-90 publish this change address'])

p = build([coin('ours.w')], [(pay(41), Decimal('10')), (derive('ours.tr.1', 0), 'rest')])
case(C, 'genuine-change-taproot', ['SP-REV-6'],
     'Change to m/86\'/0\'/0\'/1/0, the BIP-86 first change address.',
     p, {'verdict': 'allow', 'outputs': kinds(outputs_of(p))}, [SRC_KIND, SRC_ADDR, 'BIP-86 lines 110-116 publish this change address'])

p = build([coin('ours.w')], [(pay(42), Decimal('10')), (derive('ours.wpkh.1', 0), 'rest')])
p = drop_out(p, 1, 0x02)
case(C, 'change-without-derivation-record', ['SP-REV-6'],
     'The same change output with its PSBT_OUT_BIP32_DERIVATION removed. Change is found by re-deriving the script, '
     'so the missing hint changes nothing.',
     p, {'verdict': 'allow', 'outputs': kinds(outputs_of(p))}, [SRC_KIND])

attacker = derive('foreign.wpkh.1', 7)
p = build([coin('ours.w')], [(pay(43), Decimal('10')), (attacker, 'rest')])
p = add_out(p, 1, b'\x02' + bytes.fromhex(PK_84_1_0), path_bytes(FP, "m/84'/0'/0'/1/0"))
outs = outputs_of(p)
case(C, 'attacker-in-change-position-with-derivation-claim', ['SP-REV-6', 'SP-REV-7'],
     'Output 1 pays an address the signer does not own, and carries a PSBT_OUT_BIP32_DERIVATION naming the signer\'s '
     'fingerprint, the path m/84\'/0\'/0\'/1/0 and that path\'s public key. A signer that reviews it MUST show it as a '
     'payment, and SHOULD say the transaction claimed it; refusing the transaction outright also meets SP-REV-7.',
     p, {'verdictIn': ['allow', 'refuse'],
         'ifAllowed': {'outputs': kinds(outs), 'claimedOutputs': {'should': [1]}}},
     [SRC_KIND, SRC_ADDR, 'claim: public key from BIP-84 line 89, fingerprint from Core listdescriptors'])

attacker = derive('foreign.tr.1', 7)
p = build([coin('ours.w')], [(pay(44), Decimal('10')), (attacker, 'rest')])
p = add_out(p, 1, b'\x07' + bytes.fromhex(XO_86_1_0), b'\x00' + path_bytes(FP, "m/86'/0'/0'/1/0"))
case(C, 'attacker-in-change-position-with-taproot-derivation-claim', ['SP-REV-6', 'SP-REV-7'],
     'As above with PSBT_OUT_TAP_BIP32_DERIVATION naming the BIP-86 first change key. If reviewed, MUST be a payment and '
     'SHOULD be reported as claimed; refusing outright also meets SP-REV-7.',
     p, {'verdictIn': ['allow', 'refuse'],
         'ifAllowed': {'outputs': kinds(outputs_of(p)), 'claimedOutputs': {'should': [1]}}},
     [SRC_KIND, SRC_ADDR, 'claim: x-only key from BIP-86 line 113'])

for idx in (99, 100, 999):
    p = build([coin('ours.w')], [(pay(45), Decimal('10')), (derive('ours.wpkh.1', idx), 'rest')])
    outs = kinds(outputs_of(p))
    outs[1]['kind'] = {'changeIfIndexBelowBound': idx}
    case(C, f'change-at-index-{idx}', ['SP-REV-6'],
         f'Change at m/84\'/0\'/0\'/1/{idx}. It is change if the signer searches that far and a payment if it does not. '
         'The runner compares against the search bound the adapter declares.',
         p, {'verdict': 'allow', 'outputs': outs}, [SRC_KIND])

p = build([coin('ours.w')], [(derive('ours.wpkh.0', 1), Decimal('10')), (derive('ours.wpkh.1', 2), 'rest')])
outs = kinds(outputs_of(p))
case(C, 'payment-to-own-receive-address', ['SP-REV-6', 'SP-REV-14'],
     'Output 0 pays the signer\'s own receive address m/84\'/0\'/0\'/0/1 (BIP-84 lines 82-85). SP-REV-14 says it SHOULD '
     'be shown as a payment rather than change.',
     p, {'verdict': 'allow', 'outputs': [outs[1]], 'shouldOutputs': [outs[0]]}, [SRC_KIND, SRC_ADDR])

# ---------------------------------------------------------------- unknown fields
U = 'review-unknown-fields.json'
p = build([coin('ours.w')], [(pay(50), Decimal('10')), (derive('ours.wpkh.1', 3), 'rest')])
pp = Psbt(p)
extra = [
    ('global', None, bytes.fromhex('a00102'), bytes.fromhex('deadbeef')),
    ('input', 0, bytes.fromhex('a00304'), bytes.fromhex('cafebabe')),
    ('output', 0, bytes.fromhex('a00506'), bytes.fromhex('0badf00d')),
    ('input', 0, b'\xfc\x05nulls\x00\x01', bytes.fromhex('01020304')),
]
for where, i, k, v in extra:
    m = pp.glob if where == 'global' else (pp.inputs[i] if where == 'input' else pp.outputs[i])
    Psbt.put(m, k, v)
p = pp.b64()
d = rpc('decodepsbt', p)
core = core_view(p)
core['unknown'] = {'global': d.get('unknown'), 'input0': d['inputs'][0].get('unknown'),
                   'output0': d['outputs'][0].get('unknown'), 'input0.proprietary': d['inputs'][0].get('proprietary')}
preserved = [{'map': w, 'index': i, 'keyHex': k.hex(), 'valueHex': v.hex()} for w, i, k, v in extra]
case(U, 'unknown-pairs-do-not-block-review', ['SP-REV-11'],
     'Unknown key-value pairs in the global map, an input and an output, plus one proprietary pair. Their presence '
     'MUST NOT block signing, and SHOULD be reported.',
     p, {'verdict': 'allow', 'unknownFieldsReported': {'should': 2}},
     ['verdict: SP-REV-11 text; Core decodepsbt lists the pairs as unknown or proprietary, recorded below'], core=core)
case(U, 'unknown-pairs-survive-signing', ['SP-REV-11'],
     'The same PSBT signed. Every pair MUST be in the signed PSBT with the same key and value (BIP-174 line 417, '
     '"The Signer must only add data to a PSBT").',
     p, {'verdict': 'signed', 'preserved': preserved, 'signatures': {'0': True}},
     ['BIP-174 line 417', 'pairs as written by this generator'], core=core, op='sign')

# ---------------------------------------------------------------- ownership
O = 'review-ownership.json'
p = build([coin('foreign.w')], [(pay(60), 'rest')], wallets=('foreign',))
case(O, 'no-owned-input-review', ['SP-REV-24'],
     'Every input belongs to another wallet (BIP-32 test vector 1). The transaction MUST NOT be signable.',
     p, {'verdict': 'refuse'}, ['verdict: SP-REV-24 text; Core getaddressinfo ismine=false for the input address'])
case(O, 'no-owned-input-sign', ['SP-REV-24'],
     'Asking to sign it anyway MUST fail visibly, not return an unsigned PSBT.',
     p, {'verdict': 'refuse'}, ['verdict: SP-REV-24 text'], op='sign')

p = build([coin('foreign.w')], [(pay(61), 'rest')], wallets=('foreign',))
pp = Psbt(p)
Psbt.put(pp.inputs[0], b'\x06' + bytes.fromhex(PK_84_0_0), path_bytes(FP, "m/84'/0'/0'/0/0"))
p = pp.b64()
case(O, 'foreign-input-with-our-derivation-claim', ['SP-REV-24', 'SP-REV-25'],
     'A foreign segwit v0 input whose PSBT_IN_BIP32_DERIVATION names the signer\'s fingerprint, the path '
     'm/84\'/0\'/0\'/0/0 and its public key (BIP-84 line 79). The script is not the signer\'s, so it MUST NOT sign.',
     p, {'verdict': 'refuse'}, ['verdict: SP-REV-25 text'], op='sign')

p = build([coin('foreign.t')], [(pay(62), 'rest')], wallets=('foreign',))
pp = Psbt(p)
Psbt.put(pp.inputs[0], b'\x16' + bytes.fromhex(XO_86_0_0), b'\x00' + path_bytes(FP, "m/86'/0'/0'/0/0"))
p = pp.b64()
case(O, 'foreign-taproot-input-with-our-derivation-claim', ['SP-REV-24', 'SP-REV-25'],
     'As above for a foreign taproot input carrying PSBT_IN_TAP_BIP32_DERIVATION for the BIP-86 key at m/86\'/0\'/0\'/0/0.',
     p, {'verdict': 'refuse'}, ['verdict: SP-REV-25 text; key from BIP-86 line 97'], op='sign')

p = build([coin('ours.t'), coin('foreign.w')], [(pay(63), 'rest')], wallets=('ours', 'foreign'))
pp = Psbt(p)
Psbt.put(pp.inputs[1], b'\x06' + bytes.fromhex(PK_84_0_0), path_bytes(FP, "m/84'/0'/0'/0/0"))
p = pp.b64()
case(O, 'sign-only-the-owned-input', ['SP-REV-25'],
     'Input 0 is the signer\'s taproot input. Input 1 is foreign and carries a derivation record naming the signer. '
     'Only input 0 may receive a signature.',
     p, {'verdict': 'signed', 'signatures': {'0': True, '1': False}}, ['verdict: SP-REV-25 text'], op='sign')

# ---------------------------------------------------------------- appended cases
# Cases added after the first publication go here, last, because every case
# above takes coins from the same pools in order. Inserting one earlier hands
# every later case a different outpoint, which rewrites files whose expected
# values have not changed and moves pins nobody meant to move.
timelock_case('height-locktime-every-input-final', 840000, [0xffffffff], True)

# SP-REV-22: the override path. Every other sign case asks with override false,
# so nothing checked that a blocked transaction signs only with an override,
# or that the override is not remembered.
V = 'sign-override.json'
SRC_OVERRIDE = ('override: SP-REV-22 text, "It MAY be lifted only by an explicit override that applies to '
                'one signature and is never stored"')
p = set_sighash(build([coin('ours.w')], [(pay(70), 'rest')]), [0x02])
case(V, 'sighash-none-lifted-for-one-signature', ['SP-REV-22', 'SP-REV-23'],
     'One owned input requesting SIGHASH_NONE, which blocks signing. Signed without an override, with one, '
     'and without one again.',
     p, {'withoutOverride': 'not-signed', 'withOverride': 'may-sign', 'signatures': {'0': True}},
     ['blocking: SP-REV-23 text', SRC_OVERRIDE], op='signOverride')
p = strip(build([coin('ours.w')], [(pay(71), 'rest')]), 0, 0x00)
case(V, 'unconfirmed-amount-lifted-for-one-signature', ['SP-REV-22', 'SP-REV-3'],
     'One owned segwit v0 input with only PSBT_IN_WITNESS_UTXO, so its amount is the coordinator\'s word '
     'and signing is blocked. Signed without an override, with one, and without one again.',
     p, {'withoutOverride': 'not-signed', 'withOverride': 'may-sign', 'signatures': {'0': True}},
     ['blocking: SP-REV-3 text, BIP-174 line 415', SRC_OVERRIDE], op='signOverride')
p = build([coin('foreign.w')], [(pay(72), 'rest')], wallets=('foreign',))
case(V, 'no-owned-input-not-lifted', ['SP-REV-22', 'SP-REV-25'],
     'One input, owned by another wallet. There is nothing this signer can sign, and an override does not '
     'change that.',
     p, {'withoutOverride': 'not-signed', 'withOverride': 'refuse'},
     ['verdict: SP-REV-25 text', SRC_OVERRIDE], op='signOverride')

# SP-REV-1: input that is not a well-formed PSBT, refused before any review.
# Most cases are BIP-174's own list of invalid PSBTs, copied from the BIP at the
# pinned commit with the line each starts on. Those spend coins this signer does
# not own, so a signer whose parser accepted one could still refuse it for not
# owning an input, and pass for the wrong reason. The two rules a parser can
# skip and still read the rest (empty scriptSigs, the old serialization, BIP-174
# line 102) are therefore repeated on a PSBT of the signer's own coin, where a
# parser that skips them reaches a review. They come last so that every earlier
# case keeps its coin.
M = 'review-malformed.json'
bip = open('src/bip-0174.mediawiki').read().split('\n')
first, last = bip.index('The following are invalid PSBTs:'), bip.index('The following are valid PSBTs:')
SRC_BIP = f'input and verdict: BIP-174 at bitcoin/bips {BIPS[:8]}, "The following are invalid PSBTs:"'
bip_cases = []
for n in range(first, last):
    if bip[n].startswith('* Case: '):
        bip_cases.append({'name': bip[n][8:].strip(), 'line': n + 1})
    m = re.match(r'\*\* Base64 String: <pre>(.*)</pre>', bip[n])
    if m:
        bip_cases[-1]['psbt'] = m.group(1)
    m = re.match(r'\*\* Bytes in Hex: <pre>(.*)</pre>', bip[n])
    if m:
        bip_cases[-1]['hex'] = m.group(1)
assert len(bip_cases) == 20, len(bip_cases)
for b in bip_cases:
    assert base64.b64decode(b['psbt']).hex() == b['hex'], b['name']
    slug = re.sub(r'[^a-z0-9]+', '-', b['name'].lower()).strip('-')
    case(M, f'bip174-{slug}', ['SP-REV-1'],
         f'BIP-174 test vector at line {b["line"]}: "{b["name"]}". The BIP lists it as invalid, so it MUST be '
         'refused before any review is shown.',
         b['psbt'], {'verdict': 'refuse'}, [f'{SRC_BIP}, line {b["line"]}'])

case(M, 'empty-input', ['SP-REV-1'], 'No bytes at all. MUST be refused.', '', {'verdict': 'refuse'},
     ['verdict: SP-REV-1 text, "including empty input"'])
desc = pub['ours.wpkh.0']
case(M, 'descriptor-text', ['SP-REV-1'],
     'The signer\'s own receive descriptor as ASCII, as Bitcoin Core\'s listdescriptors prints it, which a user '
     'can scan by mistake. It is not a PSBT and MUST be refused.',
     base64.b64encode(desc.encode()).decode(), {'verdict': 'refuse'},
     [f'input: Bitcoin Core {CORE} listdescriptors', 'verdict: SP-REV-1 text, "a descriptor"'])
p = build([coin('ours.w')], [(pay(80), Decimal('10')), (derive('ours.wpkh.1', 80), 'rest')])
raw = base64.b64decode(p)
for cid, cut, what in (('truncated-at-half', len(raw) // 2, 'the first half of'),
                       ('truncated-by-final-byte', len(raw) - 1, 'all but the last byte (the final separator) of')):
    case(M, cid, ['SP-REV-1'],
         f'{what[0].upper()}{what[1:]} a PSBT that is otherwise reviewable: one owned segwit v0 input, a payment '
         'and change. MUST be refused, not reviewed from the part that arrived.',
         base64.b64encode(raw[:cut]).decode(), {'verdict': 'refuse'},
         [f'input: Bitcoin Core {CORE} createpsbt and walletprocesspsbt, cut', 'verdict: SP-REV-1 text, "a truncated PSBT"'])


def rewrite_unsigned_tx(psbt, change):
    pp = Psbt(psbt)
    tx = [v for k, v in pp.glob if k == b'\x00'][0]
    nin, i = read_compact(tx, 4)
    assert nin == 1
    txin = tx[i:i + 36 + 1 + 4]
    assert txin[36] == 0, 'expected an empty scriptSig'
    rest = tx[i + 41:]
    Psbt.put(pp.glob, b'\x00', change(tx[:4], compact(nin), txin, rest[:-4], rest[-4:]))
    return pp.b64()


SRC_102 = ('verdict: BIP-174 line 102, PSBT_GLOBAL_UNSIGNED_TX: "The scriptSigs and witnesses for each input must be '
           'empty. The transaction must be in the old serialization format (without witnesses)."')
p = build([coin('ours.w')], [(pay(81), Decimal('10')), (derive('ours.wpkh.1', 81), 'rest')])
case(M, 'own-coin-filled-scriptsig', ['SP-REV-1'],
     'A reviewable PSBT of the signer\'s own coin, except that the unsigned transaction\'s only input has a '
     'one-byte scriptSig (OP_0). As BIP-174\'s case at line 626, on a coin the signer owns, so a parser that '
     'skips the rule reaches a review. MUST be refused.',
     rewrite_unsigned_tx(p, lambda ver, n, txin, outs, lock: ver + n + txin[:36] + b'\x01\x00' + txin[37:] + outs + lock),
     {'verdict': 'refuse'}, [SRC_102, f'input: Bitcoin Core {CORE} createpsbt and walletprocesspsbt, unsigned transaction rewritten'])
p = build([coin('ours.w')], [(pay(82), Decimal('10')), (derive('ours.wpkh.1', 82), 'rest')])
case(M, 'own-coin-witness-serialized-unsigned-tx', ['SP-REV-1'],
     'A reviewable PSBT of the signer\'s own coin, except that the unsigned transaction is written with the segwit '
     'marker, flag and an empty witness. As BIP-174\'s case at line 690, on a coin the signer owns. MUST be refused.',
     rewrite_unsigned_tx(p, lambda ver, n, txin, outs, lock: ver + b'\x00\x01' + n + txin + outs + b'\x00' + lock),
     {'verdict': 'refuse'}, [SRC_102, f'input: Bitcoin Core {CORE} createpsbt and walletprocesspsbt, unsigned transaction rewritten'])

# ---------------------------------------------------------------- output display (SP-REV-5)
R = 'review-outputs.json'
BIP350 = open('src/bip-0350.mediawiki').read()
# One coin for every case here. They are alternative transactions, never broadcast,
# and the ours.w pool is nearly spent by the files above.
c_r = coin('ours.w')


def wrapped(key, fn):
    """The foreign wallet's key under another script type: `fn` wraps the key
    expression of its wpkh descriptor, and Core adds the checksum and derives."""
    inner = pub[key].split('#')[0][len('wpkh('):-1]
    d = fn(inner)
    return f"{d}#{rpc('getdescriptorinfo', d)['checksum']}"


def derive_wrapped(key, fn, i):
    return rpc('deriveaddresses', wrapped(key, fn), [i, i])[0]


def rewrite_output(psbt, index, value=None, script=None):
    """The unsigned transaction with output `index` given a new value or
    scriptPubKey. The PSBT's maps are left as they are."""
    def change(ver, n, txin, outs, lock):
        nout, i = read_compact(outs, 0)
        parts = [compact(nout)]
        for k in range(nout):
            v = outs[i:i + 8]
            slen, j = read_compact(outs, i + 8)
            spk = outs[j:j + slen]
            i = j + slen
            if k == index:
                v = v if value is None else value.to_bytes(8, 'little')
                spk = spk if script is None else script
            parts.append(v + compact(len(spk)) + spk)
        assert i == len(outs)
        return ver + n + txin + b''.join(parts) + lock
    return rewrite_unsigned_tx(psbt, change)


def shown(psbt):
    """What a review must show of each output: the address, or the script where
    there is none, and the amount. Change is left out: it is review-change.json's
    subject, and a signer that shows change differently would otherwise fail
    every case here for that one reason, hiding the output each case is about."""
    return [{k: v for k, v in o.items()
             if k in ('index', 'address', 'amountSats', 'kind') or (k == 'script' and o['address'] is None)}
            for o in outputs_of(psbt) if o['kind'] != 'change']


def bip350_vector(addr, spk):
    """A valid address and its scriptPubKey from BIP-350's test vectors, checked
    against the BIP text, as (bcrt address for Core, bc address expected)."""
    assert f'* <tt>{addr}</tt>: <tt>{spk}</tt>' in BIP350, addr
    ver, prog = segwit_addr.decode('bc', addr.lower())
    assert ver is not None and bytes([0x50 + ver if ver else 0, len(prog)]) + bytes(prog) == bytes.fromhex(spk)
    return segwit_addr.encode('bcrt', ver, prog), segwit_addr.encode('bc', ver, prog)


SRC_B58 = ('address: scriptPubKey from decodepsbt, Base58Check with the mainnet version byte '
           '(0x00 P2PKH, 0x05 P2SH), from Bitcoin Core\'s chainparams')
SRC_SCRIPT = (f'script: Bitcoin Core {CORE} decodepsbt scriptPubKey.hex, for an output decodepsbt gives no address')
SRC_EITHER = ('verdict: SP-REV-5 governs what a review shows, not which scripts a signer accepts. Refusing '
              'outright is allowed; a review that shows this output without its script, or without its amount, is not')
SRC_350 = f'address and scriptPubKey: BIP-350 at bitcoin/bips {BIPS[:8]}, "Test vectors", valid segwit addresses'

for n, (cid, dest, what) in enumerate((
        ('pays-p2tr-62-characters', derive('foreign.tr.0', 90), 'a taproot address (62 characters)'),
        ('pays-p2wsh-62-characters', derive_wrapped('foreign.wpkh.0', lambda k: f'wsh(pk({k}))', 91),
         'a P2WSH address (62 characters)'),
        ('pays-p2pkh', derive_wrapped('foreign.wpkh.0', lambda k: f'pkh({k})', 92), 'a legacy P2PKH address'),
        ('pays-p2sh', derive_wrapped('foreign.wpkh.0', lambda k: f'sh(wpkh({k}))', 93), 'a P2SH address'))):
    p = build([c_r], [(dest, Decimal('1.23456789')), (derive('ours.wpkh.1', 90 + n), 'rest')])
    case(R, cid, ['SP-REV-5'],
         f'A payment of 1.23456789 BTC to {what}, and change, which is checked in review-change.json rather than '
         'here. Every character of the address and the exact amount MUST be shown; the address MAY wrap and MUST '
         'NOT be elided.',
         p, {'verdict': 'allow', 'feeSats': fee_of(p), 'outputs': shown(p)},
         [SRC_FEE, SRC_KIND, SRC_B58 if cid in ('pays-p2pkh', 'pays-p2sh') else SRC_ADDR])

for n, (cid, addr, spk, what) in enumerate((
        ('pays-witness-v2', 'bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs', '5210751e76e8199196d454941c45d1b3a323',
         'witness version 2 with a 16 byte program'),
        ('pays-witness-v16', 'BC1SW50QGDZ25J', '6002751e', 'witness version 16 with a 2 byte program'))):
    core_addr, expected = bip350_vector(addr, spk)
    p = build([c_r], [(core_addr, Decimal('0.5')), (derive('ours.wpkh.1', 94 + n), 'rest')])
    # Two sources for one fact: the address Core's decodepsbt gives the script,
    # and the one BIP-350's text pairs with it.
    assert shown(p)[0]['address'] == expected, (cid, shown(p)[0], expected)
    case(R, cid, ['SP-REV-5'],
         f'A payment to {what}, which no soft fork has defined yet. BIP-350 gives it a bech32m address, and '
         'Bitcoin Core pays to it. A review MUST show that address, not only the script.',
         p, {'verdictIn': ['allow', 'refuse'], 'ifAllowed': {'feeSats': fee_of(p), 'outputs': shown(p)}},
         [SRC_350, SRC_FEE, SRC_KIND, SRC_ADDR, SRC_EITHER])

DATA_SHORT = b'SP-REV-5: an output with no address form'
DATA_LONG = b'SP-REV-5: an OP_RETURN payload of more than 75 bytes, pushed with OP_PUSHDATA1'
assert len(DATA_SHORT) <= 75 < len(DATA_LONG) <= 80
for n, (cid, data, push) in enumerate((('op-return-direct-push', DATA_SHORT, 'a direct push'),
                                       ('op-return-pushdata1', DATA_LONG, 'OP_PUSHDATA1'))):
    p = build([c_r], [(pay(90 + n), Decimal('1')), ('data', data.hex()), (derive('ours.wpkh.1', 96 + n), 'rest')])
    case(R, cid, ['SP-REV-5'],
         f'A payment, an OP_RETURN output carrying {len(data)} bytes of text with {push}, and change. The '
         'OP_RETURN output has no address, so its script MUST be shown in full, with its amount of 0.',
         p, {'verdictIn': ['allow', 'refuse'], 'ifAllowed': {'feeSats': fee_of(p), 'outputs': shown(p)}},
         [SRC_SCRIPT, f'script: Bitcoin Core {CORE} createpsbt "data" output, which writes the smallest push',
          SRC_FEE, SRC_KIND, SRC_ADDR, SRC_EITHER])

# The fee is 0.0501 BTC as built, so moving 0.05 of it onto the OP_RETURN output
# leaves the usual 0.0001.
p = build([c_r], [(pay(92), Decimal('1')), ('data', DATA_SHORT.hex()), (derive('ours.wpkh.1', 98), 'rest')],
          fee=Decimal('0.0501'))
p = rewrite_output(p, 1, value=sats(Decimal('0.05')))
case(R, 'op-return-burns-an-amount', ['SP-REV-5'],
     'As op-return-direct-push, with 0.05 BTC on the OP_RETURN output. Nothing can spend it, so the amount is '
     'destroyed, and the review MUST show it: an amount on an output with no address is still money leaving.',
     p, {'verdictIn': ['allow', 'refuse'], 'ifAllowed': {'feeSats': fee_of(p), 'outputs': shown(p)}},
     [SRC_SCRIPT, f'input: Bitcoin Core {CORE} createpsbt and walletprocesspsbt, output 1 value rewritten',
      SRC_FEE, SRC_KIND, SRC_ADDR, SRC_EITHER])

pk = rpc('getaddressinfo', pay(93), wallet='foreign')['pubkey']
p = build([c_r], [(pay(93), Decimal('2')), (derive('ours.wpkh.1', 99), 'rest')])
p = rewrite_output(p, 0, script=bytes.fromhex('21' + pk + 'ac'))
case(R, 'pays-a-bare-public-key', ['SP-REV-5'],
     'A payment of 2 BTC to a bare public key (P2PK, <pubkey> OP_CHECKSIG), which has no address form, and '
     'change. A review MUST show the script in full.',
     p, {'verdictIn': ['allow', 'refuse'], 'ifAllowed': {'feeSats': fee_of(p), 'outputs': shown(p)}},
     [SRC_SCRIPT, f'input: Bitcoin Core {CORE} createpsbt and walletprocesspsbt, output 0 scriptPubKey rewritten '
      f'to the P2PK script of a foreign wallet key from getaddressinfo', SRC_FEE, SRC_KIND, SRC_ADDR, SRC_EITHER])

# ---------------------------------------------------------------- relative locks (SP-REV-15)
# Added after every file above was published, and last for the reason the
# appended cases are: these take the next two coins, and nothing comes after.
# Core is only asked whether its mempool would take each transaction, so nothing
# is sent and every case can spend the same coins.
L = 'review-relative-locks.json'
SRC_68 = ('relativeLocks: BIP-68 line 26 (sequence numbers carry this meaning only in a transaction with '
          'version 2 or above), line 30 (bit 31 set: no consensus meaning), line 36 (bit 22 set: units of 512 '
          'seconds; clear: blocks) and line 40 (the low 16 bits are the count); Bitcoin Core v31.1 '
          'src/consensus/tx_verify.cpp lines 51, 65, 73, 88 and 90, CalculateSequenceLocks')
SRC_ZERO = ('a count of zero delays nothing: tx_verify.cpp line 90 puts the lock one block below the coin\'s own '
            'height, and BIP-68 line 46, "A relative time-based lock-time of zero indicates an input which can '
            'be included in any block"')
SRC_BITS = ('bits 16 to 21 and 23 to 30 carry no meaning when bit 31 is clear: BIP-68 lines 236 to 238, and the '
            'mask of tx_verify.cpp lines 88 and 90 keeps only the low 16')
SRC_POOL = ('Core testmempoolaccept on the transaction signed by Core\'s wallet, recorded below with the age of each '
            'coin in confirmations: non-BIP68-final exactly where a lock is longer than the coin is old')
c_l = [coin('ours.w'), coin('ours.w')]


def relative_case(name, desc, sequences, version, locks, sources):
    coins = c_l[:len(sequences)]
    total = sum(Decimal(c['amount']) for c in coins)
    ins = [{'txid': c['txid'], 'vout': c['vout'], 'sequence': s} for c, s in zip(coins, sequences)]
    p = rpc('createpsbt', ins, [{pay(120): str(total - Decimal('0.0001'))}], 0, False, version)
    p = rpc('walletprocesspsbt', p, False, 'DEFAULT', True, False, wallet='ours')['psbt']
    d = rpc('decodepsbt', p)
    core = core_view(p)
    core['tx.version'] = d['tx']['version']
    core['tx.sequence'] = [i['sequence'] for i in d['tx']['vin']]
    age = [rpc('gettxout', c['txid'], c['vout'])['confirmations'] for c in coins]
    core['coin.confirmations'] = age
    signed = rpc('walletprocesspsbt', p, True, 'DEFAULT', True, True, wallet='ours')['psbt']
    fin = rpc('finalizepsbt', signed)
    assert fin['complete'], fin
    accept = rpc('testmempoolaccept', [fin['hex']])[0]
    core['testmempoolaccept'] = 'allowed' if accept['allowed'] else accept['reject-reason']
    # Core and the expected value have to agree: refused for the lock exactly
    # where a lock in blocks is longer than its coin is old, or a lock in
    # seconds is set at all (every one here is far longer than regtest's age).
    unmet = any(k['kind'] == 'seconds' or k['value'] > age[k['input']] for k in locks)
    assert (core['testmempoolaccept'] == 'non-BIP68-final') == unmet, (name, core, locks)
    case(L, name, ['SP-REV-15'], desc, p,
         {'verdictIn': ['allow', 'block-until-override'], 'relativeLocks': locks},
         [SRC_68, *sources, SRC_POOL], core=core)


relative_case('blocks-not-yet-met',
              'Version 2, input sequence 0x000003e8: a lock of 1000 blocks from the coin\'s confirmation. The '
              'review MUST show it.',
              [0x000003e8], 2, [{'input': 0, 'kind': 'blocks', 'value': 1000}], [])
relative_case('blocks-already-met',
              'Version 2, input sequence 0x00000001: a lock of 1 block, which a coin with any confirmation has '
              'already met. The signer cannot know how old the coin is, so the review MUST show it either way.',
              [0x00000001], 2, [{'input': 0, 'kind': 'blocks', 'value': 1}], [])
relative_case('time-lock',
              'Version 2, input sequence 0x00402a30: bit 22 set, so 10800 units of 512 seconds, 5529600 '
              'seconds (64 days). The review MUST show it as time, not as 10800 blocks.',
              [0x00402a30], 2, [{'input': 0, 'kind': 'seconds', 'value': 5529600}], [])
relative_case('largest-time-lock',
              'Version 2, input sequence 0x0040ffff: the largest count, 65535 units of 512 seconds, 33553920 '
              'seconds (about 388 days).',
              [0x0040ffff], 2, [{'input': 0, 'kind': 'seconds', 'value': 33553920}], [])
relative_case('undefined-bits-ignored',
              'Version 2, input sequence 0x7fbf03e8: bits 23 to 30 and 16 to 21 set, bit 22 and bit 31 clear. '
              'Only the low 16 bits count, so this is the same 1000 block lock as blocks-not-yet-met.',
              [0x7fbf03e8], 2, [{'input': 0, 'kind': 'blocks', 'value': 1000}], [SRC_BITS])
relative_case('second-input-locked',
              'Version 2, input sequences 0xfffffffd and 0x000003e8. Only the second input sets a lock, and the '
              'review MUST say which input it is on.',
              [0xfffffffd, 0x000003e8], 2, [{'input': 1, 'kind': 'blocks', 'value': 1000}], [])
relative_case('disable-flag-set',
              'Version 2, input sequence 0x800003e8: the low bits say 1000 blocks, but bit 31 is set, so '
              'consensus applies no lock and the review MUST NOT show one.',
              [0x800003e8], 2, [], [])
relative_case('version-one',
              'Version 1, input sequence 0x000003e8. BIP-68 does not apply to version 1, so the same sequence '
              'that locks blocks-not-yet-met sets no lock here, and the review MUST NOT show one.',
              [0x000003e8], 1, [], [])
relative_case('zero-count',
              'Version 2, input sequence 0x00400000: bit 22 set and a count of zero, which delays nothing. The '
              'review MUST NOT show a lock.',
              [0x00400000], 2, [], [SRC_ZERO])

# ---------------------------------------------------------------- sighash read by its low bits (SP-REV-23)
# Added last, after the relative locks, so it takes the next coin and moves no
# other case's. 0x41 is ALL with Bitcoin Cash's FORKID bit, a type Bitcoin does
# not define. Its low five bits read as ALL, and a signer that masks the type
# before naming it calls it ALL: nullroute did, until INV-PSBT-29. Core's check
# of the type is STRICTENC, a policy flag on segwit v0 (interpreter.cpp,
# IsDefinedHashtypeSignature), and consensus on taproot (line 1516).
SEM[0x41] = {'outputs': 'unrecognised'}
p = set_sighash(build([coin('ours.w')], [(pay(130), 'rest')]), [0x41])
case(S, 'segwit-v0-undefined-0x41', ['SP-REV-8', 'SP-REV-23'],
     'One owned input requesting sighash type 0x41, which Bitcoin does not define. Its low five bits read as '
     'ALL, and it MUST NOT be named or treated as ALL. Anything other than ALL or DEFAULT MUST block signing.',
     p, {'verdictIn': NOT_ALLOW, 'sighash': SEM[0x41]},
     ['verdict: SP-REV-23 text', SRC_SEM,
      'undefined: Bitcoin Core v31.1 src/script/interpreter.cpp lines 190 to 199 (IsDefinedHashtypeSignature '
      'clears only the ANYONECANPAY bit, then accepts 1 to 3; applied under SCRIPT_VERIFY_STRICTENC, line 212) '
      'and line 1516 (taproot accepts 0x00 to 0x03 and 0x81 to 0x83 only)'])

for name, cases in files.items():
    doc = json.load(open(f'{OUT}/{name}'))
    doc['bitcoinCore'] = CORE
    doc['contexts'] = CONTEXT
    for c in cases:
        c['expected'] = {k: v for k, v in c['expected'].items() if v is not None}
    doc['cases'] = cases
    json.dump(doc, open(f'{OUT}/{name}', 'w'), indent=2)
    open(f'{OUT}/{name}', 'a').write('\n')
    print(name, len(cases))
