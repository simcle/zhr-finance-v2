// Read-only reporting contract. This does not authorize any posting type.
export const CASH_OUT_REPORTING_FIELDS = Object.freeze(['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits','netCashOut']);
export function cashOutReporting({ordinaryCashOut,replacementDebits={amount:0,count:0},reversalCredits={amount:0,count:0}}){
    const max=BigInt(Number.MAX_SAFE_INTEGER);
    const checked=value=>{if(value < -max||value>max)throw new RangeError('Cash Out reporting overflow');return Number(value);};
    const metric=row=>{if(!row||!Number.isSafeInteger(row.amount)||row.amount<0||!Number.isSafeInteger(row.count)||row.count<0||(row.count===0)!==(row.amount===0)||row.amount<row.count)throw new TypeError('Invalid Cash Out metric');return {amount:row.amount,count:row.count};};
    const ordinary=metric(ordinaryCashOut),replacement=metric(replacementDebits),reversal=metric(reversalCredits);
    const gross={amount:checked(BigInt(ordinary.amount)+BigInt(replacement.amount)),count:checked(BigInt(ordinary.count)+BigInt(replacement.count))};
    return {ordinaryCashOut:ordinary,replacementDebits:replacement,grossCashOut:gross,reversalCredits:reversal,netCashOut:checked(BigInt(gross.amount)-BigInt(reversal.amount))};
}
export function validateCashOutReporting(value,legacyGross){
    if(!Object.hasOwn(value,'ordinaryCashOut')){
        if(CASH_OUT_REPORTING_FIELDS.some(key=>Object.hasOwn(value,key)))throw new TypeError('Incomplete Cash Out reporting');
        return cashOutReporting({ordinaryCashOut:legacyGross});
    }
    const result=cashOutReporting(value);
    for(const key of CASH_OUT_REPORTING_FIELDS){
        if(key==='netCashOut'?value[key]!==result[key]:!value[key]||value[key].amount!==result[key].amount||value[key].count!==result[key].count)throw new TypeError('Inconsistent Cash Out reporting');
    }
    if(legacyGross&&(legacyGross.amount!==result.grossCashOut.amount||legacyGross.count!==result.grossCashOut.count))throw new TypeError('Inconsistent legacy gross Cash Out');
    return result;
}
