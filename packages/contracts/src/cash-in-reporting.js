// Read-only reporting contract. This does not authorize any posting type.
export const CASH_IN_REPORTING_FIELDS = Object.freeze(['ordinaryCashIn','replacementCredits','grossCashIn','reversalDebits','netCashIn']);
export function cashInReporting({ordinaryCashIn,replacementCredits={amount:0,count:0},reversalDebits={amount:0,count:0}}){
    const max=BigInt(Number.MAX_SAFE_INTEGER);
    const checked=value=>{if(value < -max||value>max)throw new RangeError('Cash In reporting overflow');return Number(value);};
    const metric=row=>{if(!row||!Number.isSafeInteger(row.amount)||row.amount<0||!Number.isSafeInteger(row.count)||row.count<0||(row.count===0)!==(row.amount===0)||row.amount<row.count)throw new TypeError('Invalid Cash In metric');return {amount:row.amount,count:row.count};};
    const ordinary=metric(ordinaryCashIn),replacement=metric(replacementCredits),reversal=metric(reversalDebits);
    const gross={amount:checked(BigInt(ordinary.amount)+BigInt(replacement.amount)),count:checked(BigInt(ordinary.count)+BigInt(replacement.count))};
    return {ordinaryCashIn:ordinary,replacementCredits:replacement,grossCashIn:gross,reversalDebits:reversal,netCashIn:checked(BigInt(gross.amount)-BigInt(reversal.amount))};
}
export function validateCashInReporting(value,legacyGross){
    if(!Object.hasOwn(value,'ordinaryCashIn')){
        if(CASH_IN_REPORTING_FIELDS.some(key=>Object.hasOwn(value,key)))throw new TypeError('Incomplete Cash In reporting');
        return cashInReporting({ordinaryCashIn:legacyGross});
    }
    const result=cashInReporting(value);
    for(const key of CASH_IN_REPORTING_FIELDS){
        if(key==='netCashIn'?value[key]!==result[key]:!value[key]||value[key].amount!==result[key].amount||value[key].count!==result[key].count)throw new TypeError('Inconsistent Cash In reporting');
    }
    if(legacyGross&&(legacyGross.amount!==result.grossCashIn.amount||legacyGross.count!==result.grossCashIn.count))throw new TypeError('Inconsistent legacy gross Cash In');
    return result;
}
