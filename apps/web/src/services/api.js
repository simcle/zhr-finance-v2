
export class ApiError extends Error {
    constructor(status, code, message) {
        super(message);

        this.name = 'ApiError';
        this.status = status;
        this.code = code;
    }
}

export async function apiRequest(
    path,
    {
        method = 'GET',
        body,
        includeErrorDetails = false
    } = {}
) {
    const hasBody = body !== undefined;

    const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: hasBody
            ? { 'Content-Type': 'application/json' }
            : {},
        ...(hasBody
            ? { body: JSON.stringify(body) }
            : {})
    });

    let data = null;

    if (response.status !== 204) {
        const contentType = response.headers.get(
            'content-type'
        ) || '';

        if (contentType.includes('application/json')) {
            try {
                data = await response.json();
            } catch {
                throw new ApiError(
                    502,
                    'INVALID_RESPONSE',
                    'Respons API tidak valid.'
                );
            }
        }
    }

    if (!response.ok) {
        const error = new ApiError(
            response.status,
            data?.error?.code || 'REQUEST_ERROR',
            data?.error?.message || 'Permintaan gagal.'
        );
        // Opt-in public machine outcome only; never copy arbitrary error metadata.
        const outcome = data?.error?.details?.outcome;
        if (includeErrorDetails && ['INSUFFICIENT_PHYSICAL_BALANCE','INSUFFICIENT_ALLOCATION_BALANCE','BALANCE_OVERFLOW','COUNTER_OVERFLOW','ALREADY_COMPENSATED','NOT_ELIGIBLE','ACCOUNT_UNAVAILABLE','CONFLICT'].includes(outcome)) {
            error.details = { outcome };
        }
        throw error;
    }

    return data;
}
