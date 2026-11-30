export class AppError extends Error {constructor(public code:string,message:string,public status=400){super(message);}}
export function message(e:unknown){return e instanceof AppError?e.message:'The operation failed. Check server connectivity and try again. Provider response details are not logged.';}
