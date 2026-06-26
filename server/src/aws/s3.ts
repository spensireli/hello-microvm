import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

export async function uploadArtifact(
  region: string,
  bucket: string,
  key: string,
  body: Buffer,
): Promise<string> {
  const s3 = new S3Client({ region });
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: "application/zip",
    }),
  );
  return `s3://${bucket}/${key}`;
}
